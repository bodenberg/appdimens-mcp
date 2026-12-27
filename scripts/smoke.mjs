// Starts an installed copy as a client would, with nothing but Node: node scripts/smoke.mjs <command> [arguments]
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

const [command, ...args] = process.argv.slice(2);
const server = spawn(command, args, { stdio: ['pipe', 'pipe', 'inherit'], shell: process.platform === 'win32' });
const answers = createInterface({ input: server.stdout })[Symbol.asyncIterator]();
const timer = setTimeout(() => { throw new Error('no answer in 60 seconds'); }, 60_000);
const send = (message) => server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
async function ask(id, method, params) {
  send({ id, method, params });
  for (;;) {
    const { value, done } = await answers.next();
    if (done) throw new Error('the server stopped');
    const message = JSON.parse(value);
    if (message.id !== id) continue;
    if (message.error) throw new Error(JSON.stringify(message.error));
    return message.result;
  }
}

const { serverInfo } = await ask(1, 'initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } });
send({ method: 'notifications/initialized' });
const { tools } = await ask(2, 'tools/list', {});
const { structuredContent } = await ask(3, 'tools/call', { name: 'calculate_sizes', arguments: { sizes: ['16sdp'], screens: [{ width: 360, height: 800 }] } });
const value = structuredContent.results[0].sizes[0].value;
if (Math.abs(value - 19.2) > 1e-4) throw new Error(`16sdp on 360 should be 19.2, not ${value}`);
const checked = await ask(4, 'tools/call', { name: 'check_project_files', arguments: { paths: ['package.json'], all_projects: true } });
if (checked.isError) throw new Error(checked.content[0].text);
console.log(`${serverInfo.name} ${serverInfo.version}: ${tools.length} tools, 16sdp on 360 is ${value}`);
clearTimeout(timer);
server.stdin.end();
