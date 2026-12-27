/** The commits this server is built from. `appdimens` also gives the shared conformance cases. */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PINS = {
  appdimens: 'a0779226dbf8e197b4f4e414efedbdde2e3cb7bb',
  'appdimens-web': '2fb964e79bee36268433830ea31054c933d41dd8',
  'appdimens-skills': 'b982ea5e5b224d6f003f74a571b30b597eb6095d',
  'appdimens-plugin': '851138019fca87cac0a24e76f087e548043b8cb6',
};

/** Downloads one pinned commit into .cache and returns its folder. */
export function fetchCommit(repo) {
  const sha = PINS[repo];
  const dir = join(dirname(fileURLToPath(import.meta.url)), '..', '.cache', `${repo}-${sha.slice(0, 7)}`);
  const git = (...args) => execFileSync('git', ['-C', dir, ...args], { stdio: ['ignore', 'ignore', 'inherit'] });
  if (!existsSync(join(dir, 'LICENSE'))) {
    mkdirSync(dir, { recursive: true });
    if (!existsSync(join(dir, '.git'))) git('init', '-q');
    git('fetch', '-q', '--depth', '1', `https://github.com/bodenberg/${repo}.git`, sha);
    git('checkout', '-q', 'FETCH_HEAD');
  }
  return dir;
}
