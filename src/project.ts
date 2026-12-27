/** Tools that read files. They exist only when the person named a folder, and never leave it. */
import { execFile } from 'node:child_process';
import { realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { lintText } from '../vendor/appdimens-skills/tools/appdimens-kit/lib/rules.mjs';
import { KIT } from './files';

export interface Finding { line: number; col: number; severity: 'error' | 'warning'; rule: string; message: string }

/** The kit tells people which command to run; an agent connected here has a tool for it. */
export function asTool(message: string): string {
  return message.replace(/node "[^"]*cli\.mjs" normalize --device <base screen> --strategy (\S+)( --text)?( --xml)? (-?[\d.]+)/g,
    (_, strategy: string, text, xml, value: string) => `call convert_design_sizes with values [${value}], strategy "${strategy}"${text ? ', kind "text"' : ''}${xml ? ', platform "android-xml"' : ''}`);
}

/** Nobody writes lines this long: it is minified code or data, and the checks take time that grows with the square of a line. */
const LONGEST_LINE = 4000;

/** Checks code sent as text. The name only says which language it is, so it is moved to a folder that cannot exist. */
export function checkCode(code: string, fileName: string, config: Record<string, unknown> | null, reactNative: boolean): { language: string | null; findings: Finding[]; skipped: number } {
  const name = fileName.replaceAll('\\', '/').split('/').filter((part) => part && part !== '.' && part !== '..').join('/');
  const { customStrategies: _file, ...rest } = config ?? {};
  let skipped = 0;
  const readable = code.split('\n').map((line) => (line.length <= LONGEST_LINE ? line : (skipped++, ''))).join('\n');
  const { lang, findings } = lintText(readable, { file: `/appdimens-mcp\0/${name}`, config: config && rest, project: reactNative ? { isReactNative: true } : null } as never) as { lang: string | null; findings: Finding[] };
  return { language: lang, skipped, findings: findings.map((f) => ({ ...f, message: asTool(f.message) })) };
}

/** Folders the person allowed, as real paths. */
export function readRoots(paths: readonly string[]): string[] {
  return paths.map((path) => {
    const real = realpathSync(resolve(path));
    if (!statSync(real).isDirectory()) throw new Error(`${path} is not a folder`);
    return real;
  });
}

/** Without --root, the folder the agent started in, unless it is one nobody meant to share. */
export function defaultRoots(cwd: string): string[] {
  const real = realpathSync(cwd);
  return real === parse(real).root || real === realpathSync(homedir()) ? [] : [real];
}

export function insideRoots(path: string, roots: readonly string[]): string {
  const candidates = isAbsolute(path) ? [path] : roots.map((root) => join(root, path));
  let exists = false;
  for (const candidate of candidates) {
    let real: string;
    try {
      real = realpathSync(candidate);
    } catch {
      continue;
    }
    exists = true;
    if (roots.some((root) => real === root || real.startsWith(root.endsWith(sep) ? root : root + sep))) return real;
  }
  // Whether something outside exists is not said.
  throw new Error(exists && !isAbsolute(path) ? `${path} leads outside the allowed folders` : `${path} was not found in the allowed folders: ${roots.join(', ')}`);
}

/** The kit follows links. What they reach outside the allowed folders is left out of every answer. */
function isInside(path: string, roots: readonly string[]): boolean {
  try {
    return insideRoots(path, roots) !== '';
  } catch {
    return false;
  }
}

/** The kit's own command, in its own process: it caches what it reads, and a server lives longer than a cache should. */
function kit(args: string[], cwd: string): Promise<string> {
  return new Promise((done, failed) => {
    execFile(process.execPath, [join(KIT, 'cli.mjs'), ...args], { cwd, timeout: 60_000, maxBuffer: 1 << 26, windowsHide: true }, (error, stdout, stderr) => {
      // Exit 1 means that it found mistakes; the answer is in stdout all the same.
      if (!error || (error.code === 1 && stdout)) done(stdout);
      else failed(new Error(error.killed ? 'It took more than a minute: name fewer files or a smaller folder' : asTool(stderr.trim() || error.message)));
    });
  });
}

const rootOf = (path: string, roots: readonly string[]) => roots.filter((r) => path === r || path.startsWith(r.endsWith(sep) ? r : r + sep)).sort((a, b) => b.length - a.length)[0]!;
const folderOf = (path: string) => (statSync(path).isDirectory() ? path : resolve(path, '..'));

export async function checkFiles(paths: readonly string[], roots: readonly string[], force: boolean) {
  const real = paths.map((p) => insideRoots(p, roots));
  const out = JSON.parse(await kit(['lint', '--json', ...(force ? ['--force'] : []), ...real], folderOf(real[0]!))) as { file: string; lang: string; findings: Finding[] }[];
  return out.filter(({ file }) => isInside(file, roots)).map(({ file, lang, findings }) => ({
    file: relative(rootOf(real.find((r) => file === r || file.startsWith(r + sep)) ?? real[0]!, roots), file).replaceAll('\\', '/'),
    language: lang,
    findings: findings.map((f) => ({ ...f, message: asTool(f.message) })),
  }));
}

interface Detected {
  declared: { platform: string; library: string }[];
  targets: { platform: string; library: string; evidence: string }[];
  designSources: { source: string; note: string; path: string }[];
  baseScreenHints: { width: number; height?: number; count: number; devices: string[]; kinds: string[] }[];
}

export async function inspectProject(path: string, roots: readonly string[]) {
  const dir = insideRoots(path, roots);
  if (!statSync(dir).isDirectory()) throw new Error(`${path} is not a folder`);
  const found = JSON.parse(await kit(['detect', dir, '--json'], dir)) as Detected;
  const short = (file: string) => relative(dir, file).replaceAll('\\', '/') || '.';
  const total = found.baseScreenHints.reduce((n, h) => n + h.count, 0);
  return {
    declared: found.declared.map(({ platform, library }) => ({ platform, library })),
    targets: found.targets.filter((t) => isInside(resolve(dir, t.evidence), roots)).map((t) => ({ platform: t.platform, library: t.library, evidence: short(t.evidence) })),
    design_sources: found.designSources.filter((s) => isInside(resolve(dir, s.path), roots)).map((s) => ({ source: s.source, path: short(s.path), note: s.note })),
    base_screens: found.baseScreenHints.map((h) => ({ width: h.width, ...(h.height ? { height: h.height } : {}), share: Math.round((h.count / total) * 100) / 100, evidence: h.kinds, devices: h.devices })),
  };
}
