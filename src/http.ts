/** The server over HTTP: /mcp for clients, /health for whoever keeps it running. */
import { createServer as createHttpServer, type Server } from 'node:http';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { hostHeaderValidation, localhostHostValidation, localhostOriginValidation, originValidation, toNodeHandler } from '@modelcontextprotocol/node';
import { version } from '../package.json';
import { createServer, type ServerOptions } from './server';

export interface HttpOptions extends ServerOptions {
  port: number;
  host: string;
  /** Names clients may use to reach it, without the port. Needed when it listens beyond this computer. */
  allowedHosts?: readonly string[];
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1']);

export async function serveHttp({ port, host, allowedHosts = [], roots }: HttpOptions): Promise<Server> {
  if (!LOOPBACK.has(host) && !allowedHosts.length) {
    throw new Error(`Listening on ${host} lets other computers in: name the hosts clients will use with --allowed-host, such as --allowed-host mcp.example.com`);
  }
  // A web page open in a browser must not be able to call this server through a name of its own (DNS rebinding).
  const guards = allowedHosts.length
    ? [hostHeaderValidation([...allowedHosts]), originValidation([...allowedHosts])]
    : [localhostHostValidation(), localhostOriginValidation()];
  const mcp = toNodeHandler(createMcpHandler(() => createServer({ roots })));

  const server = createHttpServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0];
    if (path === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ status: 'ok', version }));
    } else if (path !== '/mcp') {
      res.writeHead(404, { 'content-type': 'application/json' }).end('{"error":"The MCP endpoint is /mcp"}');
    } else if (guards.every((allows) => allows(req, res))) {
      Promise.resolve(mcp(req, res)).catch((e: unknown) => {
        console.error(e);
        if (!res.headersSent) res.writeHead(500);
        res.end();
      });
    }
  });
  await new Promise<void>((done, failed) => {
    server.once('error', failed);
    server.listen(port, host, done);
  });
  return server;
}
