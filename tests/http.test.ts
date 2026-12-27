import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { request } from 'node:http';
import { readFileSync } from 'node:fs';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { call, MAIN } from './client';

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };

async function start(...args: string[]): Promise<{ process: ChildProcess; url: string }> {
  const child = spawn(process.execPath, [MAIN, '--http', '--port', '0', ...args], { stdio: ['ignore', 'ignore', 'pipe'] });
  const url = await new Promise<string>((done, failed) => {
    let out = '';
    child.stderr!.on('data', (d) => {
      out += d;
      const m = /http:\S+/.exec(out);
      if (m) done(m[0]);
    });
    child.once('exit', () => failed(new Error(out)));
  });
  return { process: child, url };
}

/** fetch does not let a test choose Host. */
const post = (url: string, headers: Record<string, string>) => new Promise<number>((done, failed) => {
  const req = request(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers } }, (res) => {
    res.resume();
    done(res.statusCode!);
  });
  req.once('error', failed);
  req.end(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 't', version: '1' } } }));
});

describe('over HTTP', () => {
  let server: { process: ChildProcess; url: string };
  beforeAll(async () => { server = await start(); });
  afterAll(() => void server.process.kill());

  test.each([['the current protocol', { mode: 'auto' as const }], ['clients of 2025', undefined]])('serves %s', async (_, versionNegotiation) => {
    const client = new Client({ name: 'tests', version: '1.0.0' }, versionNegotiation ? { versionNegotiation } : {});
    await client.connect(new StreamableHTTPClientTransport(new URL(server.url)));
    expect(client.getServerVersion()).toMatchObject({ name: 'appdimens', version });
    expect((await call(client, 'calculate_sizes', { sizes: ['16sdp'], screens: [{ width: 360, height: 800 }] })).data.results[0].sizes[0].value).toBeCloseTo(19.2);
    // Files of the computer are only offered when the person names a folder.
    expect((await client.listTools()).tools.map((t) => t.name)).not.toContain('check_project_files');
    await client.close();
  });

  test('refuses web pages of other sites', async () => {
    expect(await post(server.url, {})).toBe(200);
    expect(await post(server.url, { host: 'evil.example' })).toBe(403);
    expect(await post(server.url, { origin: 'https://evil.example' })).toBe(403);
  });

  test('health and unknown paths', async () => {
    const base = server.url.replace('/mcp', '');
    expect(await (await fetch(`${base}/health`)).json()).toEqual({ status: 'ok', version });
    expect((await fetch(`${base}/other`)).status).toBe(404);
  });

  test('stops when asked', async () => {
    const other = await start();
    const code = new Promise((done) => other.process.once('exit', done));
    other.process.kill('SIGTERM');
    // Windows has no such signal: there it just ends.
    expect(await code).toBe(process.platform === 'win32' ? null : 0);
  });
});

test('a name of its own, beyond this computer', async () => {
  const server = await start('--host', '0.0.0.0', '--allowed-host', 'mcp.example.com');
  const url = server.url.replace('0.0.0.0', '127.0.0.1');
  expect(await post(url, { host: 'mcp.example.com' })).toBe(200);
  expect(await post(url, { host: 'mcp.example.com', origin: 'https://mcp.example.com' })).toBe(200);
  expect(await post(url, {})).toBe(403);
  server.process.kill();
});

test('the command line', () => {
  const run = (...args: string[]) => spawnSync(process.execPath, [MAIN, ...args], { encoding: 'utf8', input: '' });
  expect(run('--version').stdout).toBe(`${version}\n`);
  expect(run('--help').stdout).toContain('--allowed-host');
  expect(run('--http', '--host', '0.0.0.0')).toMatchObject({ status: 1, stderr: expect.stringContaining('--allowed-host') });
  expect(run('--port', '80')).toMatchObject({ status: 1, stderr: expect.stringContaining('--http') });
  expect(run('--http', '--port', 'x')).toMatchObject({ status: 1 });
  expect(run('--root', '/no/such/folder')).toMatchObject({ status: 1 });
  expect(run('--nope')).toMatchObject({ status: 1 });
});
