import { readEnvString, type WorkerEnv } from './env';

export type AuthMode = 'bearer' | 'oauth' | 'none';

export interface AuthSuccess {
  ok: true;
  mode: AuthMode;
  props: Record<string, unknown>;
}

export interface AuthFailure {
  ok: false;
  status: 401 | 403 | 503;
  error: string;
  message: string;
  wwwAuthenticate?: string;
}

export type AuthResult = AuthSuccess | AuthFailure;

export interface ProtectedResourceMetadata {
  resource: string;
  authorization_servers: string[];
  bearer_methods_supported: ['header'];
  scopes_supported?: string[];
}

const textEncoder = new TextEncoder();

export function resolveAuthMode(env: WorkerEnv): AuthMode | 'invalid' {
  const raw = (readEnvString(env, 'AUTH_MODE') ?? 'bearer').toLowerCase();
  if (raw === 'bearer' || raw === 'oauth' || raw === 'none') {
    return raw;
  }
  return 'invalid';
}

export function buildProtectedResourceMetadata(
  request: Request,
  env: WorkerEnv,
): ProtectedResourceMetadata {
  const origin = new URL(request.url).origin;
  const resourceBase = (readEnvString(env, 'MCP_RESOURCE_URL') ?? origin).replace(/\/+$/, '');
  const issuer = readEnvString(env, 'OAUTH_ISSUER');
  const requiredScopes = parseSpaceSeparated(readEnvString(env, 'OAUTH_REQUIRED_SCOPE'));

  return {
    resource: `${resourceBase}/mcp`,
    authorization_servers: issuer ? [issuer] : [],
    bearer_methods_supported: ['header'],
    ...(requiredScopes.length > 0 ? { scopes_supported: requiredScopes } : {}),
  };
}

export function getResourceMetadataUrl(request: Request, env: WorkerEnv): string {
  const origin = new URL(request.url).origin;
  const resourceBase = (readEnvString(env, 'MCP_RESOURCE_URL') ?? origin).replace(/\/+$/, '');
  return `${resourceBase}/.well-known/oauth-protected-resource`;
}

/**
 * Constant-time comparison over SHA-256 digests so token length and content
 * are never leaked via timing side-channels.
 */
async function timingSafeTokenEqual(provided: string, expected: string): Promise<boolean> {
  const [providedDigest, expectedDigest] = await Promise.all([
    crypto.subtle.digest('SHA-256', textEncoder.encode(provided)),
    crypto.subtle.digest('SHA-256', textEncoder.encode(expected)),
  ]);

  const subtle = crypto.subtle as SubtleCrypto & {
    timingSafeEqual?: (a: ArrayBuffer | ArrayBufferView, b: ArrayBuffer | ArrayBufferView) => boolean;
  };
  if (typeof subtle.timingSafeEqual === 'function') {
    return subtle.timingSafeEqual(providedDigest, expectedDigest);
  }

  const left = new Uint8Array(providedDigest);
  const right = new Uint8Array(expectedDigest);
  let diff = 0;
  for (let i = 0; i < left.byteLength; i++) {
    diff |= left[i] ^ right[i];
  }
  return diff === 0;
}

function extractBearerToken(request: Request): string | null {
  const header = request.headers.get('Authorization');
  if (!header) return null;
  const match = /^Bearer\s+([^\s]+)$/i.exec(header.trim());
  return match ? match[1] : null;
}

function parseSpaceSeparated(value: string | undefined): string[] {
  if (!value) return [];
  return value.split(/\s+/).map((s) => s.trim()).filter(Boolean);
}

function collectConfiguredBearerTokens(env: WorkerEnv): string[] {
  const tokens: string[] = [];
  const single = readEnvString(env, 'MCP_BEARER_TOKEN');
  if (single) tokens.push(single);

  const multi = readEnvString(env, 'MCP_BEARER_TOKENS');
  if (multi) {
    for (const part of multi.split(',')) {
      const trimmed = part.trim();
      if (trimmed) tokens.push(trimmed);
    }
  }
  return tokens;
}

function base64UrlToUint8Array(segment: string): Uint8Array<ArrayBuffer> {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function decodeBase64UrlJson<T>(segment: string): T | null {
  try {
    const bytes = base64UrlToUint8Array(segment);
    return JSON.parse(new TextDecoder().decode(bytes)) as T;
  } catch {
    return null;
  }
}

interface JwtHeader {
  alg?: string;
  kid?: string;
  typ?: string;
}

interface JwtPayload {
  iss?: string;
  sub?: string;
  aud?: string | string[];
  exp?: number;
  nbf?: number;
  scope?: string;
  scp?: string[];
  client_id?: string;
  [key: string]: unknown;
}

interface JwkKey extends JsonWebKey {
  kid?: string;
  use?: string;
  alg?: string;
}

function getCryptoVerifyParams(alg: string, jwk: JwkKey): {
  importAlgorithm: Parameters<SubtleCrypto['importKey']>[2];
  verifyAlgorithm: Parameters<SubtleCrypto['verify']>[0];
} | null {
  switch (alg) {
    case 'RS256':
      return {
        importAlgorithm: { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
        verifyAlgorithm: { name: 'RSASSA-PKCS1-v1_5' },
      };
    case 'RS384':
      return {
        importAlgorithm: { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-384' },
        verifyAlgorithm: { name: 'RSASSA-PKCS1-v1_5' },
      };
    case 'RS512':
      return {
        importAlgorithm: { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-512' },
        verifyAlgorithm: { name: 'RSASSA-PKCS1-v1_5' },
      };
    case 'ES256':
      return {
        importAlgorithm: { name: 'ECDSA', namedCurve: jwk.crv ?? 'P-256' },
        verifyAlgorithm: { name: 'ECDSA', hash: 'SHA-256' },
      };
    case 'ES384':
      return {
        importAlgorithm: { name: 'ECDSA', namedCurve: jwk.crv ?? 'P-384' },
        verifyAlgorithm: { name: 'ECDSA', hash: 'SHA-384' },
      };
    case 'ES512':
      return {
        importAlgorithm: { name: 'ECDSA', namedCurve: jwk.crv ?? 'P-521' },
        verifyAlgorithm: { name: 'ECDSA', hash: 'SHA-512' },
      };
    default:
      return null;
  }
}

function checkClaims(
  claims: JwtPayload,
  env: WorkerEnv,
  metadataUrl: string,
): AuthFailure | null {
  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof claims.exp === 'number' && claims.exp <= nowSec) {
    return {
      ok: false,
      status: 401,
      error: 'invalid_token',
      message: 'Access token has expired.',
      wwwAuthenticate: `Bearer resource_metadata="${metadataUrl}", error="invalid_token", error_description="The access token expired"`,
    };
  }
  if (typeof claims.nbf === 'number' && claims.nbf > nowSec + 30) {
    return {
      ok: false,
      status: 401,
      error: 'invalid_token',
      message: 'Access token is not yet valid.',
      wwwAuthenticate: `Bearer resource_metadata="${metadataUrl}", error="invalid_token"`,
    };
  }

  const expectedIssuer = readEnvString(env, 'OAUTH_ISSUER');
  if (expectedIssuer && claims.iss !== expectedIssuer) {
    return {
      ok: false,
      status: 401,
      error: 'invalid_token',
      message: 'Access token issuer mismatch.',
      wwwAuthenticate: `Bearer resource_metadata="${metadataUrl}", error="invalid_token"`,
    };
  }

  const expectedAudience = readEnvString(env, 'OAUTH_AUDIENCE');
  if (expectedAudience) {
    const audList = Array.isArray(claims.aud)
      ? claims.aud
      : typeof claims.aud === 'string'
        ? [claims.aud]
        : [];
    if (!audList.includes(expectedAudience)) {
      return {
        ok: false,
        status: 401,
        error: 'invalid_token',
        message: 'Access token audience mismatch.',
        wwwAuthenticate: `Bearer resource_metadata="${metadataUrl}", error="invalid_token"`,
      };
    }
  }

  const requiredScopes = parseSpaceSeparated(readEnvString(env, 'OAUTH_REQUIRED_SCOPE'));
  if (requiredScopes.length > 0) {
    const granted = new Set<string>([
      ...parseSpaceSeparated(typeof claims.scope === 'string' ? claims.scope : undefined),
      ...(Array.isArray(claims.scp) ? claims.scp : []),
    ]);
    const missing = requiredScopes.filter((scope) => !granted.has(scope));
    if (missing.length > 0) {
      return {
        ok: false,
        status: 403,
        error: 'insufficient_scope',
        message: `Missing required OAuth scope(s): ${missing.join(' ')}`,
        wwwAuthenticate: `Bearer resource_metadata="${metadataUrl}", error="insufficient_scope", scope="${requiredScopes.join(' ')}"`,
      };
    }
  }

  return null;
}

async function verifyJwtWithJwks(
  token: string,
  jwksUrl: string,
  env: WorkerEnv,
  metadataUrl: string,
): Promise<AuthResult> {
  const parts = token.split('.');
  if (parts.length !== 3) {
    return {
      ok: false,
      status: 401,
      error: 'invalid_token',
      message: 'Malformed JWT access token.',
      wwwAuthenticate: `Bearer resource_metadata="${metadataUrl}", error="invalid_token"`,
    };
  }

  const [headerSeg, payloadSeg, sigSeg] = parts;
  const header = decodeBase64UrlJson<JwtHeader>(headerSeg);
  const payload = decodeBase64UrlJson<JwtPayload>(payloadSeg);
  if (!header?.alg || !payload) {
    return {
      ok: false,
      status: 401,
      error: 'invalid_token',
      message: 'Unable to parse JWT header or payload.',
      wwwAuthenticate: `Bearer resource_metadata="${metadataUrl}", error="invalid_token"`,
    };
  }

  const jwksResponse = await fetch(jwksUrl, {
    headers: { Accept: 'application/json' },
  });
  if (!jwksResponse.ok) {
    return {
      ok: false,
      status: 503,
      error: 'auth_upstream_error',
      message: 'Failed to retrieve OAuth JWKS.',
    };
  }

  const jwks = (await jwksResponse.json()) as { keys?: JwkKey[] };
  const keys = Array.isArray(jwks.keys) ? jwks.keys : [];
  const candidateKeys = header.kid
    ? keys.filter((k) => k.kid === header.kid)
    : keys.filter((k) => !k.use || k.use === 'sig');

  const signingInput = textEncoder.encode(`${headerSeg}.${payloadSeg}`);
  const signature = base64UrlToUint8Array(sigSeg);

  let verified = false;
  for (const jwk of candidateKeys) {
    const params = getCryptoVerifyParams(header.alg, jwk);
    if (!params) continue;
    try {
      const cryptoKey = await crypto.subtle.importKey(
        'jwk',
        jwk,
        params.importAlgorithm,
        false,
        ['verify'],
      );
      const valid = await crypto.subtle.verify(
        params.verifyAlgorithm,
        cryptoKey,
        signature,
        signingInput,
      );
      if (valid) {
        verified = true;
        break;
      }
    } catch {
      // Try next matching JWK.
    }
  }

  if (!verified) {
    return {
      ok: false,
      status: 401,
      error: 'invalid_token',
      message: 'JWT signature verification failed.',
      wwwAuthenticate: `Bearer resource_metadata="${metadataUrl}", error="invalid_token"`,
    };
  }

  const claimFailure = checkClaims(payload, env, metadataUrl);
  if (claimFailure) return claimFailure;

  return {
    ok: true,
    mode: 'oauth',
    props: {
      authMode: 'oauth',
      sub: payload.sub ?? null,
      clientId: payload.client_id ?? null,
      scope: payload.scope ?? (Array.isArray(payload.scp) ? payload.scp.join(' ') : ''),
    },
  };
}

async function verifyTokenWithIntrospection(
  token: string,
  introspectionUrl: string,
  env: WorkerEnv,
  metadataUrl: string,
): Promise<AuthResult> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/x-www-form-urlencoded',
    Accept: 'application/json',
  };
  const clientId = readEnvString(env, 'OAUTH_CLIENT_ID');
  const clientSecret = readEnvString(env, 'OAUTH_CLIENT_SECRET');
  if (clientId && clientSecret) {
    headers.Authorization = `Basic ${btoa(`${clientId}:${clientSecret}`)}`;
  }

  const body = new URLSearchParams({ token });
  const response = await fetch(introspectionUrl, {
    method: 'POST',
    headers,
    body: body.toString(),
  });
  if (!response.ok) {
    return {
      ok: false,
      status: 503,
      error: 'auth_upstream_error',
      message: 'OAuth token introspection endpoint returned an error.',
    };
  }

  const payload = (await response.json()) as JwtPayload & { active?: boolean };
  if (payload.active !== true) {
    return {
      ok: false,
      status: 401,
      error: 'invalid_token',
      message: 'Access token is inactive or revoked.',
      wwwAuthenticate: `Bearer resource_metadata="${metadataUrl}", error="invalid_token"`,
    };
  }

  const claimFailure = checkClaims(payload, env, metadataUrl);
  if (claimFailure) return claimFailure;

  return {
    ok: true,
    mode: 'oauth',
    props: {
      authMode: 'oauth',
      sub: payload.sub ?? null,
      clientId: payload.client_id ?? null,
      scope: typeof payload.scope === 'string' ? payload.scope : '',
    },
  };
}

export async function authenticateRequest(
  request: Request,
  env: WorkerEnv,
): Promise<AuthResult> {
  const mode = resolveAuthMode(env);

  if (mode === 'invalid') {
    return {
      ok: false,
      status: 503,
      error: 'server_misconfigured',
      message: 'Invalid AUTH_MODE configuration. Expected "bearer", "oauth", or "none".',
    };
  }

  if (mode === 'none') {
    return {
      ok: true,
      mode: 'none',
      props: { authMode: 'none' },
    };
  }

  if (mode === 'bearer') {
    const expectedTokens = collectConfiguredBearerTokens(env);
    if (expectedTokens.length === 0) {
      return {
        ok: false,
        status: 503,
        error: 'server_misconfigured',
        message: 'Bearer authentication is enabled, but MCP_BEARER_TOKEN is not configured.',
      };
    }

    const provided = extractBearerToken(request);
    if (!provided) {
      return {
        ok: false,
        status: 401,
        error: 'unauthorized',
        message: 'Missing Authorization: Bearer <token> header.',
        wwwAuthenticate: 'Bearer realm="ziwei-doushu-mcp"',
      };
    }

    // Evaluate every configured token without short-circuiting.
    let matched = false;
    for (const candidate of expectedTokens) {
      const equal = await timingSafeTokenEqual(provided, candidate);
      if (equal) matched = true;
    }

    if (!matched) {
      return {
        ok: false,
        status: 401,
        error: 'invalid_token',
        message: 'Invalid Bearer token.',
        wwwAuthenticate: 'Bearer realm="ziwei-doushu-mcp", error="invalid_token"',
      };
    }

    return {
      ok: true,
      mode: 'bearer',
      props: { authMode: 'bearer' },
    };
  }

  // OAuth 2.1 Resource Server mode
  const jwksUrl = readEnvString(env, 'OAUTH_JWKS_URL');
  const introspectionUrl = readEnvString(env, 'OAUTH_INTROSPECTION_URL');
  if (!jwksUrl && !introspectionUrl) {
    return {
      ok: false,
      status: 503,
      error: 'server_misconfigured',
      message: 'OAuth authentication is enabled, but neither OAUTH_JWKS_URL nor OAUTH_INTROSPECTION_URL is configured.',
    };
  }

  const metadataUrl = getResourceMetadataUrl(request, env);
  const token = extractBearerToken(request);
  if (!token) {
    return {
      ok: false,
      status: 401,
      error: 'unauthorized',
      message: 'Missing OAuth Bearer access token.',
      wwwAuthenticate: `Bearer resource_metadata="${metadataUrl}"`,
    };
  }

  if (jwksUrl && token.split('.').length === 3) {
    return verifyJwtWithJwks(token, jwksUrl, env, metadataUrl);
  }
  if (introspectionUrl) {
    return verifyTokenWithIntrospection(token, introspectionUrl, env, metadataUrl);
  }
  return verifyJwtWithJwks(token, jwksUrl!, env, metadataUrl);
}
