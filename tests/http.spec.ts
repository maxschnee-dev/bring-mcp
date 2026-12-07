import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import type { BringService } from '../src/bringClient.js';
import { createBringHttpApp, createNodeHttpServer, resolveHttpConfig, type BringHttpApp } from '../src/http.js';
import { resolveTransport } from '../src/index.js';

const listUuid = '11111111-1111-4111-8111-111111111111';
const token = 'test-secret-token';

function fakeService(): BringService {
  return {
    loadLists: jest.fn().mockResolvedValue({
      lists: [{ listUuid, name: 'Groceries', theme: 'ch.publisheria.bring.theme.1' }],
    }),
  } as unknown as BringService;
}

describe('resolveHttpConfig', () => {
  it('defaults to loopback with localhost host/origin protection', () => {
    const config = resolveHttpConfig({});
    expect(config).toMatchObject({ host: '127.0.0.1', port: 3000, path: '/mcp', authToken: undefined });
    expect(config.allowedHosts).toContain('localhost');
    expect(config.allowedOrigins).toContain('localhost');
  });

  it('refuses a public bind without a token', () => {
    expect(() => resolveHttpConfig({ MCP_HOST: '0.0.0.0' })).toThrow(/MCP_AUTH_TOKEN/);
  });

  it('allows a public bind with a token or explicit opt-out', () => {
    expect(resolveHttpConfig({ MCP_HOST: '0.0.0.0', MCP_AUTH_TOKEN: 'x' }).allowedHosts).toBeUndefined();
    expect(() => resolveHttpConfig({ MCP_HOST: '0.0.0.0', MCP_ALLOW_UNAUTHENTICATED: 'true' })).not.toThrow();
  });

  it('parses port, path and allowlists', () => {
    const config = resolveHttpConfig({
      PORT: '8080',
      MCP_PATH: 'bring',
      MCP_ALLOWED_HOSTS: 'bring.example.com, other.example.com',
    });
    expect(config).toMatchObject({ port: 8080, path: '/bring' });
    expect(config.allowedHosts).toEqual(['bring.example.com', 'other.example.com']);
  });

  it('rejects an invalid port', () => {
    expect(() => resolveHttpConfig({ PORT: 'abc' })).toThrow(/Invalid port/);
  });
});

describe('resolveTransport', () => {
  it('picks the transport from flags, then MCP_TRANSPORT, defaulting to stdio', () => {
    expect(resolveTransport([], {})).toBe('stdio');
    expect(resolveTransport(['--http'], {})).toBe('http');
    expect(resolveTransport([], { MCP_TRANSPORT: 'HTTP' })).toBe('http');
    expect(resolveTransport(['--stdio'], { MCP_TRANSPORT: 'http' })).toBe('stdio');
    expect(() => resolveTransport([], { MCP_TRANSPORT: 'sse' })).toThrow(/Unknown MCP_TRANSPORT/);
  });
});

describe('HTTP server', () => {
  let app: BringHttpApp;
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    app = createBringHttpApp(fakeService(), { path: '/mcp', authToken: token }, '2.0.0-test');
    server = createNodeHttpServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await app.close();
    jest.restoreAllMocks();
  });

  it('serves a health check without auth', async () => {
    const response = await fetch(`${baseUrl}/health`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok' });
  });

  it('returns 404 for unknown paths', async () => {
    expect((await fetch(`${baseUrl}/nope`)).status).toBe(404);
  });

  it.each([undefined, 'Bearer wrong-token', `Basic ${token}`])('rejects authorization header %p', async (header) => {
    const response = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(header ? { Authorization: header } : {}) },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toContain('Bearer');
  });

  it.each(['legacy', 'modern'] as const)('serves MCP tools to a %s client with a valid token', async (mode) => {
    const client = new Client(
      { name: `bring-mcp-http-${mode}-test`, version: '1.0.0' },
      mode === 'modern' ? { versionNegotiation: { mode: { pin: '2026-07-28' } } } : undefined,
    );
    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    });
    await client.connect(transport);
    try {
      const tools = await client.listTools();
      expect(tools.tools).toHaveLength(16);
      const result = await client.callTool({ name: 'loadLists', arguments: {} });
      expect(result.structuredContent).toEqual({
        lists: [{ listUuid, name: 'Groceries', theme: 'ch.publisheria.bring.theme.1' }],
      });
    } finally {
      await client.close();
    }
  });
});

describe('Host and Origin validation', () => {
  it('rejects disallowed Host and Origin headers', async () => {
    const app = createBringHttpApp(fakeService(), {
      path: '/mcp',
      allowedHosts: ['localhost'],
      allowedOrigins: ['localhost'],
    });
    try {
      const badHost = await app.fetch(new Request('http://evil.example/health', { headers: { host: 'evil.example' } }));
      expect(badHost.status).toBe(403);
      const badOrigin = await app.fetch(
        new Request('http://localhost/health', { headers: { host: 'localhost', origin: 'https://evil.example' } }),
      );
      expect(badOrigin.status).toBe(403);
      const ok = await app.fetch(new Request('http://localhost/health', { headers: { host: 'localhost' } }));
      expect(ok.status).toBe(200);
    } finally {
      await app.close();
    }
  });
});
