import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Client } from '@modelcontextprotocol/client';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { defaultRoots } from '../src/project';
import { call, connect } from './client';

let dir: string;
let project: string;
let client: Client;

beforeAll(async () => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'appdimens-mcp-')));
  project = join(dir, 'app');
  mkdirSync(join(project, 'src'), { recursive: true });
  mkdirSync(join(dir, 'app-secret'));
  writeFileSync(join(dir, 'app-secret', 'Secret.css'), 'a { padding: 77px }');
  writeFileSync(join(dir, 'app-secret', 'secret.fig'), '');
  writeFileSync(join(project, 'home.fig'), '');
  writeFileSync(join(project, 'package.json'), '{"dependencies":{"webdimens":"3.2.1"}}');
  writeFileSync(join(project, 'src', 'home.css'), 'a { padding: 16px }\nb { padding: 16sdp }');
  symlinkSync(join(dir, 'app-secret'), join(project, 'src', 'link'), 'junction');
  client = await connect(['--root', project]);
});
afterAll(async () => {
  await client.close();
  rmSync(dir, { recursive: true, force: true });
});

test('checks the files of the project and nothing its links lead to', async () => {
  const { data, text } = await call(client, 'check_project_files', { paths: ['.'] });
  expect(data).toMatchObject({ checked: 1, warnings: 1, files: [{ file: 'src/home.css', language: 'css' }] });
  expect(text).not.toMatch(/77|cli\.mjs/);
});

test('sees a change made while it runs', async () => {
  writeFileSync(join(project, 'src', 'home.css'), 'a { padding: 16sdp }');
  expect((await call(client, 'check_project_files', { paths: ['src/home.css'] })).data.warnings).toBe(0);
  writeFileSync(join(project, 'appdimens.config.json'), '{"targets":[]}');
  await expect(call(client, 'check_project_files', { paths: ['src'] })).rejects.toThrow(/appdimens\.config\.json is invalid/);
  rmSync(join(project, 'appdimens.config.json'));
});

test('never leaves the allowed folder', async () => {
  for (const path of ['..', '../app-secret', join(dir, 'app-secret'), 'src/link', 'src/link/Secret.css', '/etc', '/', 'missing', '-h', '--config']) {
    await expect(call(client, 'check_project_files', { paths: [path] }), path).rejects.toThrow(/allowed folders/);
    await expect(call(client, 'inspect_project', { path }), path).rejects.toThrow(/allowed folders/);
  }
});

test('inspect_project', async () => {
  const { data } = await call(client, 'inspect_project');
  expect(data.targets).toEqual([{ platform: 'web', library: 'webdimens', evidence: 'package.json' }]);
  expect(data.design_sources.map((s: { path: string }) => s.path)).toEqual(['home.fig']);
  await expect(call(client, 'inspect_project', { path: 'package.json' })).rejects.toThrow(/not a folder/);
});

test('which folders are allowed', async () => {
  expect(defaultRoots('/')).toEqual([]);
  expect(defaultRoots(homedir())).toEqual([]);
  expect(defaultRoots(project)).toEqual([project]);
  const names = async (args: string[], options = {}) => {
    const c = await connect(args, options);
    const { tools } = await c.listTools();
    await c.close();
    return tools.some((t) => t.name === 'inspect_project');
  };
  expect(await names([], { cwd: project })).toBe(true);
  expect(await names([], { cwd: homedir() })).toBe(false);
  expect(await names([], { cwd: homedir(), env: { APPDIMENS_ROOTS: project } })).toBe(true);
  expect(await names([project, dir], { cwd: homedir() })).toBe(true);
  expect(await names(['--no-files'], { cwd: project })).toBe(false);
});
