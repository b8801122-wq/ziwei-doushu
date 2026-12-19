/**
 * End-to-end integration tests for the Cloudflare Workers Streamable HTTP MCP Server.
 * Covers /health, CORS, Bearer/OAuth 2.1 auth, RFC 9728 metadata, Streamable HTTP
 * initialize / tools/list / tools/call, inputSchema + outputSchema + structuredContent.
 */
import assert from 'node:assert/strict';
import Module from 'node:module';

// Match patterns-sihua-bonus.test.ts convention: provide no-op `server-only` when running via tsx.
const origLoad = (Module as unknown as { _load: (...args: unknown[]) => unknown })._load;
(Module as unknown as { _load: (id: string, parent: unknown, isMain: boolean) => unknown })._load =
  function patchedLoad(id: string, parent: unknown, isMain: boolean) {
    if (id === 'server-only') return {};
    return origLoad.call(this, id, parent, isMain);
  };

import type { WorkerEnv } from '../../mcp/env';

const TEST_TOKEN = 'test-secret-token-alpha-12345';
const ROTATED_TOKEN = 'test-secret-token-beta-67890';

function makeEnv(overrides: Partial<WorkerEnv> = {}): WorkerEnv {
  return {
    AUTH_MODE: 'bearer',
    CORS_ALLOWED_ORIGINS: '*',
    MCP_BEARER_TOKEN: TEST_TOKEN,
    ...overrides,
  };
}

async function parseMcpBody(response: Response): Promise<Record<string, unknown>> {
  const contentType = response.headers.get('Content-Type') ?? '';
  const text = await response.text();
  if (contentType.includes('text/event-stream')) {
    const dataLines = text
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .filter(Boolean);
    assert.ok(dataLines.length > 0, `Expected SSE data frame, got: ${text}`);
    return JSON.parse(dataLines[dataLines.length - 1]) as Record<string, unknown>;
  }
  return JSON.parse(text) as Record<string, unknown>;
}

async function main() {
  const { handleWorkerRequest } = await import('../../mcp/index');

  const mockCtx = {
    waitUntil() {},
    passThroughOnException() {},
    props: {},
  } as unknown as Parameters<typeof handleWorkerRequest>[2];

  async function mcpRpc(
    env: WorkerEnv,
    method: string,
    params: Record<string, unknown> = {},
    options: { token?: string; protocolVersion?: string; origin?: string } = {},
  ) {
    const headers: Record<string, string> = {
      Host: 'ziwei-doushu-mcp.example.workers.dev',
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    };
    if (options.token !== undefined) {
      headers.Authorization = `Bearer ${options.token}`;
    } else if (env.AUTH_MODE === 'bearer') {
      headers.Authorization = `Bearer ${TEST_TOKEN}`;
    }
    if (options.protocolVersion) {
      headers['MCP-Protocol-Version'] = options.protocolVersion;
    }
    if (options.origin) {
      headers.Origin = options.origin;
    }

    const req = new Request('https://ziwei-doushu-mcp.example.workers.dev/mcp', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method,
        params,
      }),
    });
    return handleWorkerRequest(req, env, mockCtx);
  }

  // ── 1. Health & CORS ──────────────────────────────────────────────────────
  {
    const res = await handleWorkerRequest(
      new Request('https://ziwei-doushu-mcp.example.workers.dev/health'),
      makeEnv(),
      mockCtx,
    );
  assert.equal(res.status, 200);
  const body = (await res.json()) as Record<string, unknown>;
  assert.equal(body.status, 'ok');
  assert.equal(body.endpoint, '/mcp');
  assert.equal(body.transport, 'streamable-http');
  assert.equal(body.authMode, 'bearer');
  assert.ok(res.headers.get('X-Request-Id'), 'X-Request-Id header should be present');

  const preflight = await handleWorkerRequest(
    new Request('https://ziwei-doushu-mcp.example.workers.dev/mcp', {
      method: 'OPTIONS',
      headers: { Origin: 'https://gemini.google.com' },
    }),
    makeEnv(),
    mockCtx,
  );
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), '*');
  assert.match(preflight.headers.get('Access-Control-Allow-Headers') ?? '', /Authorization/);
  assert.match(preflight.headers.get('Access-Control-Allow-Headers') ?? '', /MCP-Protocol-Version/);

  // Restricted CORS rejects unlisted origin
  const blocked = await handleWorkerRequest(
    new Request('https://ziwei-doushu-mcp.example.workers.dev/mcp', {
      method: 'POST',
      headers: { Origin: 'https://evil.example.com' },
    }),
    makeEnv({ CORS_ALLOWED_ORIGINS: 'https://gemini.google.com' }),
    mockCtx,
  );
  assert.equal(blocked.status, 403);
}

// ── 2. Authentication Middleware (Bearer + OAuth 2.1 + None) ──────────────
{
  // Fail-closed when bearer secret is missing
  const misconfigured = await mcpRpc(
    makeEnv({ MCP_BEARER_TOKEN: undefined }),
    'tools/list',
    {},
    { token: 'anything' },
  );
  assert.equal(misconfigured.status, 503);

  // Missing Authorization header -> 401
  const missingHeader = await handleWorkerRequest(
    new Request('https://ziwei-doushu-mcp.example.workers.dev/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    }),
    makeEnv(),
    mockCtx,
  );
  assert.equal(missingHeader.status, 401);
  assert.match(missingHeader.headers.get('WWW-Authenticate') ?? '', /^Bearer /);

  // Wrong token -> 401
  const wrongToken = await mcpRpc(makeEnv(), 'tools/list', {}, { token: 'wrong-token' });
  assert.equal(wrongToken.status, 401);

  // Rotated token via MCP_BEARER_TOKENS -> 200
  const rotatedRes = await mcpRpc(
    makeEnv({ MCP_BEARER_TOKENS: `${TEST_TOKEN},${ROTATED_TOKEN}` }),
    'tools/list',
    {},
    { token: ROTATED_TOKEN },
  );
  assert.equal(rotatedRes.status, 200);

  // OAuth 2.1 Protected Resource Metadata (RFC 9728) + RS256 JWT verification
  const oauthEnv = makeEnv({
    AUTH_MODE: 'oauth',
    MCP_BEARER_TOKEN: undefined,
    MCP_RESOURCE_URL: 'https://ziwei-doushu-mcp.example.workers.dev',
    OAUTH_ISSUER: 'https://auth.example.com',
    OAUTH_AUDIENCE: 'https://ziwei-doushu-mcp.example.workers.dev/mcp',
    OAUTH_JWKS_URL: 'https://auth.example.com/.well-known/jwks.json',
    OAUTH_REQUIRED_SCOPE: 'mcp:read',
  });

  const metaRes = await handleWorkerRequest(
    new Request('https://ziwei-doushu-mcp.example.workers.dev/.well-known/oauth-protected-resource'),
    oauthEnv,
    mockCtx,
  );
  assert.equal(metaRes.status, 200);
  const meta = (await metaRes.json()) as Record<string, unknown>;
  assert.equal(meta.resource, 'https://ziwei-doushu-mcp.example.workers.dev/mcp');
  assert.deepEqual(meta.authorization_servers, ['https://auth.example.com']);

  // Missing OAuth token advertises resource_metadata
  const oauthUnauth = await handleWorkerRequest(
    new Request('https://ziwei-doushu-mcp.example.workers.dev/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    }),
    oauthEnv,
    mockCtx,
  );
  assert.equal(oauthUnauth.status, 401);
  assert.match(
    oauthUnauth.headers.get('WWW-Authenticate') ?? '',
    /resource_metadata="https:\/\/ziwei-doushu-mcp\.example\.workers\.dev\/\.well-known\/oauth-protected-resource"/,
  );

  // Sign a real RS256 JWT and mock JWKS fetch
  const keyPair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  );
  const publicJwk = {
    ...(await crypto.subtle.exportKey('jwk', keyPair.publicKey)),
    kid: 'test-key-1',
    use: 'sig',
    alg: 'RS256',
  };

  const toB64Url = (input: Uint8Array | string) => {
    const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
    return Buffer.from(bytes).toString('base64url');
  };

  const signJwt = async (payload: Record<string, unknown>) => {
    const headerSeg = toB64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'test-key-1' }));
    const payloadSeg = toB64Url(JSON.stringify(payload));
    const sig = await crypto.subtle.sign(
      { name: 'RSASSA-PKCS1-v1_5' },
      keyPair.privateKey,
      new TextEncoder().encode(`${headerSeg}.${payloadSeg}`),
    );
    return `${headerSeg}.${payloadSeg}.${toB64Url(new Uint8Array(sig))}`;
  };

  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const target = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (target === 'https://auth.example.com/.well-known/jwks.json') {
      return Response.json({ keys: [publicJwk] });
    }
    return origFetch(input, init);
  }) as typeof fetch;

  try {
    const now = Math.floor(Date.now() / 1000);
    const validJwt = await signJwt({
      iss: 'https://auth.example.com',
      aud: 'https://ziwei-doushu-mcp.example.workers.dev/mcp',
      sub: 'user-42',
      scope: 'mcp:read',
      exp: now + 300,
    });
    const okOauth = await mcpRpc(oauthEnv, 'tools/list', {}, { token: validJwt });
    assert.equal(okOauth.status, 200);

    const lowScopeJwt = await signJwt({
      iss: 'https://auth.example.com',
      aud: 'https://ziwei-doushu-mcp.example.workers.dev/mcp',
      sub: 'user-42',
      scope: 'profile',
      exp: now + 300,
    });
    const forbiddenOauth = await mcpRpc(oauthEnv, 'tools/list', {}, { token: lowScopeJwt });
    assert.equal(forbiddenOauth.status, 403);
  } finally {
    globalThis.fetch = origFetch;
  }
}

// ── 2b. Tokenless mode (AUTH_MODE="none") + Accept header normalization ──
{
  const openEnv = makeEnv({ AUTH_MODE: 'none', MCP_BEARER_TOKEN: undefined });
  for (const accept of ['application/json', '*/*']) {
    const openRes = await handleWorkerRequest(
      new Request('https://ziwei-doushu.example.workers.dev/mcp', {
        method: 'POST',
        headers: {
          Host: 'ziwei-doushu.example.workers.dev',
          'Content-Type': 'application/json',
          Accept: accept,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 99,
          method: 'initialize',
          params: {
            protocolVersion: '2025-03-26',
            capabilities: {},
            clientInfo: { name: 'gemini-connector', version: '1.0.0' },
          },
        }),
      }),
      openEnv,
      mockCtx,
    );
    assert.equal(openRes.status, 200, `AUTH_MODE=none with Accept:${accept} should return 200`);
  }
}

// ── 3. Streamable HTTP MCP Protocol: initialize & tools/list ──────────────
{
  const initRes = await mcpRpc(makeEnv(), 'initialize', {
    protocolVersion: '2025-03-26',
    capabilities: {},
    clientInfo: { name: 'test-client', version: '1.0.0' },
  });
  assert.equal(initRes.status, 200);
  const initBody = await parseMcpBody(initRes);
  const initResult = initBody.result as {
    serverInfo: { name: string; version: string };
    capabilities: { tools?: unknown };
  };
  assert.equal(initResult.serverInfo.name, 'ziwei-doushu-mcp');
  assert.ok(initResult.capabilities.tools, 'Server must advertise tools capability');

  const listRes = await mcpRpc(makeEnv(), 'tools/list');
  assert.equal(listRes.status, 200);
  const listBody = await parseMcpBody(listRes);
  const tools = (listBody.result as {
    tools: Array<{
      name: string;
      description?: string;
      inputSchema?: unknown;
      outputSchema?: unknown;
      annotations?: { readOnlyHint?: boolean };
    }>;
  }).tools;

  assert.equal(tools.length, 6, 'Should expose exactly 6 compact tools');
  const expectedNames = [
    'ziwei_generate_chart',
    'ziwei_analyze_patterns',
    'ziwei_query_yunxian',
    'ziwei_compare_charts',
    'ziwei_convert_calendar',
    'ziwei_search_classics',
  ];
  assert.deepEqual(
    tools.map((t) => t.name).sort(),
    expectedNames.sort(),
  );

  for (const tool of tools) {
    assert.ok(tool.inputSchema, `${tool.name} must define inputSchema`);
    assert.ok(tool.outputSchema, `${tool.name} must define outputSchema`);
    assert.ok(
      (tool.description?.length ?? 0) > 0 && (tool.description?.length ?? 0) <= 120,
      `${tool.name} description should stay concise (<= 120 chars)`,
    );
    assert.equal(tool.annotations?.readOnlyHint, true, `${tool.name} should be readOnlyHint=true`);
  }
}

// ── 4. End-to-End tools/call for all 6 tools ──────────────────────────────
async function callTool(name: string, args: Record<string, unknown>) {
  const res = await mcpRpc(makeEnv(), 'tools/call', { name, arguments: args });
  assert.equal(res.status, 200, `${name} HTTP status should be 200`);
  const body = await parseMcpBody(res);
  assert.equal(body.error, undefined, `${name} JSON-RPC error: ${JSON.stringify(body.error)}`);
  return body.result as {
    isError?: boolean;
    content: Array<{ type: string; text: string }>;
    structuredContent?: Record<string, unknown>;
  };
}

// 4a. ziwei_generate_chart (clockHour + city true solar time)
{
  const result = await callTool('ziwei_generate_chart', {
    year: 1990,
    month: 5,
    day: 15,
    gender: 'male',
    clockHour: 14,
    clockMinute: 30,
    city: '台北',
    includePatterns: true,
  });
  assert.notEqual(result.isError, true);
  assert.ok(result.structuredContent, 'ziwei_generate_chart must return structuredContent');
  assert.equal(result.structuredContent.solarDate, '1990-05-15');
  assert.equal((result.structuredContent.palaces as unknown[]).length, 12);
  const ts = result.structuredContent.trueSolar as { applied: boolean; resolvedCity?: string };
  assert.equal(ts.applied, true);
  assert.match(ts.resolvedCity ?? '', /台北/);
}

// 4b. ziwei_generate_chart rejects impossible date cleanly with isError=true
{
  const result = await callTool('ziwei_generate_chart', {
    year: 2025,
    month: 2,
    day: 30,
    gender: 'female',
    hourBranch: 6,
  });
  assert.equal(result.isError, true);
  assert.match(result.content[0]?.text ?? '', /無效的公曆日期/);
}

// 4c. ziwei_analyze_patterns
{
  const result = await callTool('ziwei_analyze_patterns', {
    year: 1988,
    month: 8,
    day: 18,
    gender: 'female',
    hourBranch: 3,
    includeDingZa: true,
  });
  assert.notEqual(result.isError, true);
  assert.ok(result.structuredContent);
  assert.equal(typeof result.structuredContent.totalPatterns, 'number');
  assert.ok(Array.isArray(result.structuredContent.patterns));
  assert.ok(Array.isArray(result.structuredContent.dingZa));
}

// 4d. ziwei_query_yunxian
{
  const result = await callTool('ziwei_query_yunxian', {
    year: 1995,
    month: 3,
    day: 10,
    gender: 'male',
    hourBranch: 5,
    targetYear: 2026,
    lunarMonth: 5,
    lunarDay: 15,
    targetHourBranch: 6,
  });
  assert.notEqual(result.isError, true);
  assert.ok(result.structuredContent);
  assert.equal(result.structuredContent.targetYear, 2026);
  const siHua = result.structuredContent.siHua as Record<string, unknown>;
  assert.ok(siHua.natal && siHua.liuNian && siHua.liuYue && siHua.liuRi && siHua.liuShi);
}

// 4e. ziwei_compare_charts
{
  const result = await callTool('ziwei_compare_charts', {
    personA: { year: 1990, month: 5, day: 15, gender: 'male', hourBranch: 6 },
    personB: { year: 1992, month: 11, day: 8, gender: 'female', hourBranch: 9 },
    relationType: 'marriage',
  });
  assert.notEqual(result.isError, true);
  assert.ok(result.structuredContent);
  const interactions = result.structuredContent.interactions as {
    aNatalSiHuaIntoB: unknown[];
    bNatalSiHuaIntoA: unknown[];
  };
  assert.equal(interactions.aNatalSiHuaIntoB.length, 4);
  assert.equal(interactions.bNatalSiHuaIntoA.length, 4);
}

// 4f. ziwei_convert_calendar
{
  const cityLookup = await callTool('ziwei_convert_calendar', {
    mode: 'lookup_city',
    city: '北京',
  });
  assert.notEqual(cityLookup.isError, true);
  assert.ok(((cityLookup.structuredContent?.cities as unknown[]) ?? []).length > 0);

  const s2l = await callTool('ziwei_convert_calendar', {
    mode: 'solar_to_lunar',
    year: 1990,
    month: 6,
    day: 20,
  });
  assert.notEqual(s2l.isError, true);
  assert.equal((s2l.structuredContent?.chinaDst as { inEffect: boolean }).inEffect, true);

  const l2s = await callTool('ziwei_convert_calendar', {
    mode: 'lunar_to_solar',
    year: 2023,
    month: 2,
    day: 15,
    isLeapMonth: true,
  });
  assert.notEqual(l2s.isError, true);
  assert.equal(l2s.structuredContent?.solarDate, '2023-04-05');

  const tst = await callTool('ziwei_convert_calendar', {
    mode: 'true_solar_time',
    year: 1995,
    month: 7,
    day: 1,
    clockHour: 12,
    clockMinute: 0,
    city: '乌鲁木齐',
  });
  assert.notEqual(tst.isError, true);
  assert.equal((tst.structuredContent?.trueSolar as { corrected: boolean }).corrected, true);
}

// 4g. ziwei_search_classics
{
  const books = await callTool('ziwei_search_classics', { mode: 'list_books' });
  assert.notEqual(books.isError, true);
  assert.equal((books.structuredContent?.books as unknown[]).length, 3);

  const search = await callTool('ziwei_search_classics', {
    mode: 'search',
    query: '紫微',
    limit: 5,
  });
  assert.notEqual(search.isError, true);
  assert.ok(((search.structuredContent?.classicsHits as unknown[]) ?? []).length > 0);

  const marriage = await callTool('ziwei_search_classics', {
    mode: 'star_marriage',
    starName: '太陰',
  });
  assert.notEqual(marriage.isError, true);
  assert.equal((marriage.structuredContent?.starMarriage as { star: string }).star, '太阴');
}

  console.log('✓ MCP Streamable HTTP server integration tests passed (health, CORS, auth, 6 tools).');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
