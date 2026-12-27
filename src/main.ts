#!/usr/bin/env node
/** The command: stdio by default, HTTP with --http. On stdio, stdout belongs to the protocol. */
import type { AddressInfo } from 'node:net';
import { delimiter } from 'node:path';
import { parseArgs } from 'node:util';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { version } from '../package.json';
import { serveHttp } from './http';
import { defaultRoots, readRoots } from './project';
import { createServer } from './server';

const HELP = `appdimens-mcp ${version}: AppDimens for any MCP client

  appdimens-mcp [folder…]                       speak MCP on stdin and stdout, as clients start it
  appdimens-mcp --http [--port 3333] [folder…]  serve http://127.0.0.1:3333/mcp

  folder                 folders the project tools may read. Also --root <folder>, or APPDIMENS_ROOTS
                         separated by "${delimiter}". Without any: the current folder on stdio (never the home
                         folder or the root of the disk), none on HTTP.
  --no-files             no project tools at all
  --host <address>       address to listen on. Default 127.0.0.1
  --allowed-host <name>  name clients use to reach the server, required beyond this computer; repeat it
  --version, --help
`;

async function main() {
  const { values: o, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      http: { type: 'boolean' }, port: { type: 'string' }, host: { type: 'string' }, 'allowed-host': { type: 'string', multiple: true },
      root: { type: 'string', multiple: true }, 'no-files': { type: 'boolean' }, version: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
    },
  });
  if (o.help) return void process.stdout.write(HELP);
  if (o.version) return void process.stdout.write(`${version}\n`);

  const args = [...(o.root ?? []), ...positionals];
  const named = args.length ? args : (process.env.APPDIMENS_ROOTS ?? '').split(delimiter).filter(Boolean);
  const roots = o['no-files'] ? [] : named.length ? readRoots(named) : o.http ? [] : defaultRoots(process.cwd());

  if (!o.http) {
    if (o.port ?? o.host ?? o['allowed-host']) throw new Error('--port, --host and --allowed-host need --http');
    return void serveStdio(() => createServer({ roots }));
  }
  const port = Number(o.port ?? 3333);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`--port ${o.port} is not a port`);
  const host = o.host ?? '127.0.0.1';
  const server = await serveHttp({ port, host, allowedHosts: o['allowed-host'], roots });
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      server.close();
      server.closeAllConnections();
    });
  }
  console.error(`AppDimens MCP ${version} on http://${host.includes(':') ? `[${host}]` : host}:${(server.address() as AddressInfo).port}/mcp`);
}

main().catch((e: unknown) => {
  console.error(`appdimens-mcp: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
});
