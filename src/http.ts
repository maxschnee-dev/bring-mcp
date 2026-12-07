import { timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import {
  createMcpHandler,
  hostHeaderValidationResponse,
  localhostAllowedHostnames,
  localhostAllowedOrigins,
  originValidationResponse,
  type McpHttpHandler,
} from '@modelcontextprotocol/server';
import type { BringService } from './bringClient.js';
import { createBringServer } from './server.js';

export type HttpServerConfig = {
  host: string;
  port: number;
  /** Path the MCP endpoint is served on. */
  path: string;
  /** Static bearer token clients must send. `undefined` disables auth. */
  authToken?: string;
  /** Allowed `Host` header hostnames. `undefined` skips the check. */
  allowedHosts?: string[];
  /** Allowed browser `Origin` hostnames. `undefined` skips the check. */
  allowedOrigins?: string[];
};

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);

function splitList(value: string | undefined): string[] | undefined {
  const items = value
    ?.split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  return items && items.length > 0 ? items : undefined;
}

export function resolveHttpConfig(environment: NodeJS.ProcessEnv = process.env): HttpServerConfig {
  const host = environment.MCP_HOST ?? environment.HOST ?? '127.0.0.1';
  const port = Number(environment.MCP_PORT ?? environment.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`Invalid port: ${environment.MCP_PORT ?? environment.PORT}`);
  }

  const rawPath = environment.MCP_PATH ?? '/mcp';
  const path = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
  const authToken = environment.MCP_AUTH_TOKEN || undefined;
  const isLoopback = LOOPBACK_HOSTS.has(host);

  if (!isLoopback && !authToken && environment.MCP_ALLOW_UNAUTHENTICATED !== 'true') {
    throw new Error(
      `Refusing to listen on ${host} without MCP_AUTH_TOKEN: anyone who can reach this server could read and change your Bring! lists. Set MCP_AUTH_TOKEN, or set MCP_ALLOW_UNAUTHENTICATED=true if access is restricted another way.`,
    );
  }

  // On loopback, default to DNS-rebinding protection. On a public bind the
  // public hostname is unknown, so the check is opt-in via MCP_ALLOWED_HOSTS.
  const allowedHosts =
    splitList(environment.MCP_ALLOWED_HOSTS) ?? (isLoopback ? localhostAllowedHostnames() : undefined);
  const allowedOrigins =
    splitList(environment.MCP_ALLOWED_ORIGINS) ?? (isLoopback ? localhostAllowedOrigins() : undefined);

  return { host, port, path, authToken, allowedHosts, allowedOrigins };
}

function tokenMatches(header: string | null, expected: string): boolean {
  const match = /^Bearer\s+(.+)$/i.exec(header ?? '');
  if (!match) return false;
  const given = Buffer.from(match[1].trim());
  const wanted = Buffer.from(expected);
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}

function unauthorized(): Response {
  return new Response(
    JSON.stringify({ error: 'invalid_token', error_description: 'Missing or invalid bearer token' }),
    {
      status: 401,
      headers: { 'Content-Type': 'application/json', 'WWW-Authenticate': 'Bearer realm="bring-mcp"' },
    },
  );
}

export type BringHttpApp = {
  fetch: (request: Request) => Promise<Response>;
  close: () => Promise<void>;
  handler: McpHttpHandler;
};

/**
 * Builds the fetch-shaped HTTP app: health check, Host/Origin validation,
 * bearer auth, then the MCP Streamable HTTP endpoint. A single BringService is
 * shared by all requests so the Bring! login is reused.
 */
export function createBringHttpApp(
  service: BringService,
  config: Pick<HttpServerConfig, 'path' | 'authToken' | 'allowedHosts' | 'allowedOrigins'>,
  version?: string,
): BringHttpApp {
  const handler = createMcpHandler(() => createBringServer(service, version), {
    onerror: (error) => console.error('MCP HTTP error:', error),
  });

  const fetch = async (request: Request): Promise<Response> => {
    const rejected =
      (config.allowedHosts && hostHeaderValidationResponse(request, config.allowedHosts)) ||
      (config.allowedOrigins && originValidationResponse(request, config.allowedOrigins));
    if (rejected) return rejected;

    const { pathname } = new URL(request.url);
    if (pathname === '/health' && request.method === 'GET') {
      return Response.json({ status: 'ok' });
    }
    if (pathname !== config.path) {
      return new Response('Not found', { status: 404 });
    }
    if (config.authToken && !tokenMatches(request.headers.get('authorization'), config.authToken)) {
      return unauthorized();
    }
    return handler.fetch(request);
  };

  return { fetch, close: () => handler.close(), handler };
}

function toWebRequest(req: IncomingMessage, signal: AbortSignal): Request {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) value.forEach((v) => headers.append(name, v));
    else if (value !== undefined) headers.set(name, value);
  }
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  return new Request(url, {
    method: req.method,
    headers,
    body: hasBody ? (Readable.toWeb(req) as ReadableStream) : undefined,
    signal,
    // Required by Node's fetch when streaming a request body.
    ...(hasBody ? { duplex: 'half' } : {}),
  } as RequestInit);
}

async function writeWebResponse(response: Response, res: ServerResponse): Promise<void> {
  res.writeHead(response.status, Object.fromEntries(response.headers));
  if (!response.body) {
    res.end();
    return;
  }
  // Flush headers immediately so SSE streams start without buffering.
  res.flushHeaders();
  await new Promise<void>((resolve) => {
    const body = Readable.fromWeb(response.body as NodeReadableStream);
    body.on('error', () => res.destroy());
    res.on('close', () => {
      body.destroy();
      resolve();
    });
    body.pipe(res);
  });
}

export function createNodeHttpServer(app: Pick<BringHttpApp, 'fetch'>): Server {
  return createServer((req, res) => {
    const abort = new AbortController();
    res.on('close', () => abort.abort());
    app
      .fetch(toWebRequest(req, abort.signal))
      .then((response) => writeWebResponse(response, res))
      .catch((error) => {
        console.error('Unhandled HTTP error:', error);
        if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end('Internal server error');
      });
  });
}
