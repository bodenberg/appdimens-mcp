// Packs the server as an .mcpb file, which desktop apps install with a double click.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const MCPB = '@anthropic-ai/mcpb@2.1.2';
const root = fileURLToPath(new URL('..', import.meta.url));
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const stage = mkdtempSync(join(tmpdir(), 'appdimens-mcpb-'));
const npm = (command, args, cwd) => execFileSync(process.platform === 'win32' ? `${command}.cmd` : command, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });

try {
  for (const path of ['dist', 'vendor/appdimens', 'vendor/appdimens-skills', 'LICENSE', 'README.md', 'package-lock.json']) cpSync(join(root, path), join(stage, path), { recursive: true });
  const { devDependencies, scripts, ...rest } = pkg;
  writeFileSync(join(stage, 'package.json'), JSON.stringify({ ...rest, devDependencies }, null, 2));
  npm('npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], stage);

  const client = new Client({ name: 'bundle', version: pkg.version });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [join(stage, 'dist/main.mjs'), '--root', stage] }));
  const { tools } = await client.listTools();
  const { prompts } = await client.listPrompts();
  await client.close();

  writeFileSync(join(stage, 'manifest.json'), JSON.stringify({
    manifest_version: '0.3',
    name: pkg.name,
    display_name: 'AppDimens',
    version: pkg.version,
    description: pkg.description,
    author: { name: 'Jean Bodenberg', url: 'https://github.com/bodenberg' },
    repository: { type: 'git', url: 'https://github.com/bodenberg/appdimens-mcp' },
    homepage: pkg.homepage,
    documentation: pkg.homepage,
    support: pkg.bugs.url,
    license: pkg.license,
    keywords: pkg.keywords,
    server: {
      type: 'node',
      entry_point: 'dist/main.mjs',
      mcp_config: { command: 'node', args: ['${__dirname}/dist/main.mjs', '${user_config.project_folders}'], env: {} },
    },
    user_config: {
      project_folders: { type: 'directory', title: 'Project folders', description: 'Folders whose code AppDimens may read to check sizes. Nothing is written.', multiple: true, required: true },
    },
    compatibility: { platforms: ['darwin', 'win32', 'linux'], runtimes: { node: pkg.engines.node } },
    tools: tools.map(({ name, title }) => ({ name, description: title })),
    prompts_generated: prompts.length > 0,
  }, null, 2));

  mkdirSync(join(root, 'build'), { recursive: true });
  const out = join(root, 'build', `${pkg.name}-${pkg.version}.mcpb`);
  npm('npx', ['--yes', MCPB, 'validate', join(stage, 'manifest.json')], stage);
  npm('npx', ['--yes', MCPB, 'pack', stage, out], stage);
  console.log(out);
} finally {
  rmSync(stage, { recursive: true, force: true });
}
