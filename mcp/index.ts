import { createMcpHandler } from 'agents/mcp/server';
import {
  authenticateRequest,
  buildProtectedResourceMetadata,
  resolveAuthMode,
} from './auth';
import { readEnvString, type WorkerEnv } from './env';
import { createZiweiMcpServer, MCP_SERVER_NAME, MCP_SERVER_VERSION } from './server';

const MCP_ENDPOINT = '/mcp';
const ALLOWED_METHODS = 'GET, POST, DELETE, OPTIONS';
const ALLOWED_HEADERS = [
  'Content-Type',
  'Authorization',
  'Accept',
  'MCP-Protocol-Version',
  'Mcp-Session-Id',
  'Mcp-Method',
  'Mcp-Name',
  'Last-Event-ID',
].join(', ');
const EXPOSED_HEADERS = [
  'Mcp-Session-Id',
  'MCP-Protocol-Version',
  'WWW-Authenticate',
  'X-Request-Id',
].join(', ');

interface CorsDecision {
  allowed: boolean;
  allowOrigin?: string;
  varyOrigin?: boolean;
}

function parseCommaList(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw.split(',').map((item) => item.trim()).filter(Boolean);
}

function isValidHttpOrigin(origin: string): boolean {
  try {
    const parsed = new URL(origin);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function evaluateCors(request: Request, env: WorkerEnv): CorsDecision {
  const origin = request.headers.get('Origin');
  const configured = parseCommaList(readEnvString(env, 'CORS_ALLOWED_ORIGINS') ?? '*');
  const allowWildcard = configured.includes('*');

  if (!origin) {
    return {
      allowed: true,
      allowOrigin: allowWildcard ? '*' : configured[0],
      varyOrigin: !allowWildcard,
    };
  }

  if (!isValidHttpOrigin(origin)) {
    return { allowed: false };
  }

  if (allowWildcard) {
    return { allowed: true, allowOrigin: '*', varyOrigin: false };
  }

  if (configured.includes(origin)) {
    return { allowed: true, allowOrigin: origin, varyOrigin: true };
  }

  return { allowed: false };
}

function applyResponseHeaders(
  response: Response,
  cors: CorsDecision,
  requestId: string,
  extraHeaders?: Record<string, string>,
): Response {
  const headers = new Headers(response.headers);
  if (cors.allowOrigin) {
    headers.set('Access-Control-Allow-Origin', cors.allowOrigin);
  }
  headers.set('Access-Control-Allow-Methods', ALLOWED_METHODS);
  headers.set('Access-Control-Allow-Headers', ALLOWED_HEADERS);
  headers.set('Access-Control-Expose-Headers', EXPOSED_HEADERS);
  headers.set('Access-Control-Max-Age', '86400');
  if (cors.varyOrigin) {
    headers.append('Vary', 'Origin');
  }
  headers.set('X-Request-Id', requestId);
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      headers.set(k, v);
    }
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function jsonResponse(
  body: unknown,
  status: number,
  cors: CorsDecision,
  requestId: string,
  extraHeaders?: Record<string, string>,
): Response {
  const base = Response.json(body, { status });
  return applyResponseHeaders(base, cors, requestId, extraHeaders);
}

export async function handleWorkerRequest(
  request: Request,
  env: WorkerEnv,
  ctx: ExecutionContext,
): Promise<Response> {
  const requestId = crypto.randomUUID();
  const startedAt = Date.now();
  const url = new URL(request.url);
  const cors = evaluateCors(request, env);

  try {
    // Reject invalid or disallowed browser origins early.
    if (!cors.allowed) {
      console.warn(JSON.stringify({
        event: 'origin_rejected',
        requestId,
        method: request.method,
        path: url.pathname,
      }));
      return jsonResponse(
        {
          error: 'forbidden_origin',
          message: 'Origin is not allowed by CORS policy.',
          requestId,
        },
        403,
        { allowed: false },
        requestId,
      );
    }

    // Handle CORS preflight across all routes.
    if (request.method === 'OPTIONS') {
      return applyResponseHeaders(new Response(null, { status: 204 }), cors, requestId);
    }

    // Public health check endpoint.
    if (request.method === 'GET' && (url.pathname === '/health' || url.pathname === '/')) {
      return jsonResponse(
        {
          status: 'ok',
          service: MCP_SERVER_NAME,
          version: MCP_SERVER_VERSION,
          transport: 'streamable-http',
          endpoint: MCP_ENDPOINT,
          authMode: resolveAuthMode(env),
        },
        200,
        cors,
        requestId,
      );
    }

    // OAuth 2.1 Protected Resource Metadata (RFC 9728).
    if (
      request.method === 'GET'
      && (url.pathname === '/.well-known/oauth-protected-resource'
        || url.pathname === `/.well-known/oauth-protected-resource${MCP_ENDPOINT}`)
    ) {
      if (resolveAuthMode(env) !== 'oauth') {
        return jsonResponse(
          {
            error: 'oauth_disabled',
            message: 'OAuth Protected Resource Metadata is only enabled when AUTH_MODE="oauth".',
            requestId,
          },
          404,
          cors,
          requestId,
        );
      }
      const metadata = buildProtectedResourceMetadata(request, env);
      return jsonResponse(metadata, 200, cors, requestId);
    }

    // Streamable HTTP MCP endpoint.
    if (url.pathname === MCP_ENDPOINT) {
      const auth = await authenticateRequest(request, env);
      if (!auth.ok) {
        console.warn(JSON.stringify({
          event: 'auth_rejected',
          requestId,
          method: request.method,
          path: url.pathname,
          status: auth.status,
          error: auth.error,
        }));
        return jsonResponse(
          {
            error: auth.error,
            message: auth.message,
            requestId,
          },
          auth.status,
          cors,
          requestId,
          auth.wwwAuthenticate ? { 'WWW-Authenticate': auth.wwwAuthenticate } : undefined,
        );
      }

      const allowedHostnames = parseCommaList(readEnvString(env, 'ALLOWED_HOSTNAMES'));
      const mcpHandler = createMcpHandler(createZiweiMcpServer, {
        route: MCP_ENDPOINT,
        // Origin and CORS are enforced by this Worker's middleware above.
        corsOptions: false,
        allowedOriginHostnames: '*',
        ...(allowedHostnames.length > 0 ? { allowedHostnames } : {}),
        authContext: { props: auth.props },
      });

      // Some MCP HTTP clients (and probes) omit `text/event-stream` or send `*/*` on POST /mcp.
      // Normalize Accept so Streamable HTTP transport does not reject them with 406.
      let mcpRequest = request;
      if (request.method === 'POST') {
        const accept = request.headers.get('Accept') ?? '';
        const hasJson = accept.includes('application/json');
        const hasSse = accept.includes('text/event-stream');
        if (!hasJson || !hasSse) {
          const normalizedHeaders = new Headers(request.headers);
          normalizedHeaders.set('Accept', 'application/json, text/event-stream');
          mcpRequest = new Request(request, { headers: normalizedHeaders });
        }
      }

      const response = await mcpHandler(mcpRequest, env, ctx);
      console.log(JSON.stringify({
        event: 'mcp_request',
        requestId,
        method: request.method,
        path: url.pathname,
        status: response.status,
        authMode: auth.mode,
        durationMs: Date.now() - startedAt,
      }));
      return applyResponseHeaders(response, cors, requestId);
    }

    return jsonResponse(
      {
        error: 'not_found',
        message: `Unknown route "${url.pathname}". Use ${MCP_ENDPOINT} for MCP Streamable HTTP or /health for status.`,
        requestId,
      },
      404,
      cors,
      requestId,
    );
  } catch (error) {
    console.error(JSON.stringify({
      event: 'unhandled_error',
      requestId,
      method: request.method,
      path: url.pathname,
      error: error instanceof Error ? error.message : String(error),
    }));
    return jsonResponse(
      {
        error: 'internal_server_error',
        message: 'An unexpected error occurred while processing the request.',
        requestId,
      },
      500,
      cors,
      requestId,
    );
  }
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return handleWorkerRequest(request, env as WorkerEnv, ctx);
  },
} satisfies ExportedHandler<Env>;
