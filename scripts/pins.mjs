/** The commits this server is built from. `appdimens` also gives the shared conformance cases. */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PINS = {
  appdimens: '3eadf4cece058585e9f6378c63aafc81e442c21e',
  'appdimens-web': 'bfa79f43668a152e43d7d4ece429dda4e9e435cc',
  'appdimens-skills': 'c61b1ae789155c703056099fa0d279b917d37d82',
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
