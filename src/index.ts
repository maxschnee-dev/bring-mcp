#!/usr/bin/env node

import 'dotenv/config';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { BringClient } from './bringClient.js';
import { createBringHttpApp, createNodeHttpServer, resolveHttpConfig } from './http.js';
import { readPackageVersion } from './packageInfo.js';
import { createBringServer } from './server.js';

export type BringCredentials = {
  email: string;
  password: string;
  usesLegacyNames: boolean;
};

export function resolveCredentials(environment: NodeJS.ProcessEnv = process.env): BringCredentials {
  const email = environment.BRING_EMAIL ?? environment.MAIL;
  const password = environment.BRING_PASSWORD ?? environment.PW;

  if (!email || !password) {
    throw new Error(
      'Missing BRING_EMAIL or BRING_PASSWORD environment variables. Please provide your Bring! credentials through the environment or a .env file.',
    );
  }

  return {
    email,
    password,
    usesLegacyNames: !environment.BRING_EMAIL || !environment.BRING_PASSWORD,
  };
}

export type TransportMode = 'stdio' | 'http';

export function resolveTransport(
  argv: string[] = process.argv.slice(2),
  environment: NodeJS.ProcessEnv = process.env,
): TransportMode {
  if (argv.includes('--http')) return 'http';
  if (argv.includes('--stdio')) return 'stdio';
  const fromEnv = environment.MCP_TRANSPORT?.toLowerCase();
  if (fromEnv === 'http' || fromEnv === 'stdio') return fromEnv;
  if (fromEnv) throw new Error(`Unknown MCP_TRANSPORT "${environment.MCP_TRANSPORT}". Use "stdio" or "http".`);
  return 'stdio';
}

function startHttp(client: BringClient, version: string): void {
  const config = resolveHttpConfig();
  const app = createBringHttpApp(client, config, version);
  const server = createNodeHttpServer(app);

  server.listen(config.port, config.host, () => {
    const auth = config.authToken ? 'bearer token required' : 'NO authentication';
    console.error(
      `MCP server for Bring! API v${version} listening on http://${config.host}:${config.port}${config.path} (${auth})`,
    );
  });

  const shutdown = () => {
    server.close();
    void app.close().finally(() => process.exit(0));
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

export function main(): void {
  const transport = resolveTransport();
  const credentials = resolveCredentials();
  if (credentials.usesLegacyNames) {
    console.error(
      'Deprecation warning: MAIL and PW are legacy aliases. Please migrate to BRING_EMAIL and BRING_PASSWORD.',
    );
  }

  const version = readPackageVersion();

  if (transport === 'http') {
    // One client for all HTTP requests so the Bring! login is reused.
    startHttp(new BringClient(credentials.email, credentials.password), version);
    return;
  }

  serveStdio(() => createBringServer(new BringClient(credentials.email, credentials.password), version), {
    legacy: 'serve',
    onerror: (error) => console.error('MCP transport error:', error),
  });
  console.error(`MCP server for Bring! API v${version} is running on STDIO`);
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error('Fatal error starting MCP server:', error);
    process.exitCode = 1;
  }
}
