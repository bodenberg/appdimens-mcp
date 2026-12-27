/** The commits this server is built from. `appdimens` also gives the shared conformance cases. */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PINS = {
  appdimens: '620b3b2184d352c8dd5605e736c00bce71c00912',
  'appdimens-web': '89a0f390838fef83a43ccf5e14ed597bd9e8d665',
  'appdimens-skills': 'd92bd8a683a13959e8962d0535bf491468daf2fa',
  'appdimens-plugin': '8a41eb156a2505e6cf394734b14d4ef25722b77c',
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
