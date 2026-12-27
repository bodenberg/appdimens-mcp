/** Real clients against the built server, started the way an agent starts it. */
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

export const MAIN = fileURLToPath(new URL('../dist/main.mjs', import.meta.url));

export async function connect(args: string[] = ['--no-files'], options: { cwd?: string; env?: Record<string, string> } = {}): Promise<Client> {
  const client = new Client({ name: 'tests', version: '1.0.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [MAIN, ...args], ...options }));
  return client;
}

export type Result = any;

export async function call(client: Client, name: string, input: Record<string, unknown> = {}): Promise<{ data: Result; text: string }> {
  const r = await client.callTool({ name, arguments: input });
  const text = (r.content as { text: string }[])[0]!.text;
  if (r.isError) throw new Error(text);
  return { data: r.structuredContent, text };
}
