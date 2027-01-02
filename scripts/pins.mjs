/** The commits this server is built from. `appdimens` also gives the shared conformance cases. */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PINS = {
  appdimens: 'bc27b3576c9918efe4ed235700c93f41cd45d63a',
  'appdimens-web': '89a0f390838fef83a43ccf5e14ed597bd9e8d665',
  'appdimens-skills': 'e0e0be6841477ce69feb516d413bb9f42caab5ad',
  'appdimens-plugin': '85973706552c526ecc0ab5d1bbefb8f70a99adfc',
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
