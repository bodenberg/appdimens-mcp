// Copies the math, the checks and the guides from the repositories that own them. This server never has its own version of
// a formula or a guide: vendor/ is always exactly the commits below.
//
//   node scripts/sync-vendor.mjs            fetch the pinned commits and rewrite vendor/
//   node scripts/sync-vendor.mjs --check    fail if vendor/ is not exactly that
//   node scripts/sync-vendor.mjs --from <folder with the checkouts>
//
// To update: change the commits, run it, then `npm run check` and `npm run conformance`.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchCommit, PINS } from './pins.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const vendor = join(root, 'vendor');

/** What each repository gives: files, or folders ending in `/`. `edit` is the only change ever made to a copy. */
const SOURCES = {
  'appdimens-web': {
    paths: ['src/core/constants.ts', 'src/core/defs.ts', 'src/core/enums.ts', 'src/core/metrics.ts', 'src/core/runtime.ts', 'src/core/scaled.ts',
      'src/core/space.ts', 'src/core/strategy.ts', 'src/core/tokens.ts', 'src/strategies/', 'src/custom/engine.ts', 'src/custom/expression.ts',
      'src/resize.ts', 'src/units.ts'],
  },
  'appdimens-plugin': {
    paths: ['src/core/code.ts', 'src/core/model.ts', 'src/core/plan.ts', 'src/core/scaling.ts'],
    // The plugin has its own copy of the two repositories below; here they are neighbours.
    edit: (text) => text.replaceAll("'../vendor/webdimens/", "'../../../appdimens-web/src/")
      .replaceAll("'../vendor/kit/", "'../../../appdimens-skills/tools/appdimens-kit/lib/"),
  },
  'appdimens-skills': { paths: ['tools/appdimens-kit/cli.mjs', 'tools/appdimens-kit/lib/', 'schemas/', 'skills/'] },
  appdimens: { paths: ['DOCS/CUSTOM.md', 'DOCS/EXAMPLES.md', 'DOCS/GUIDE.md', 'DOCS/MIGRATION.md', 'DOCS/ORIENTATION.md', 'DOCS/PLATFORMS.md', 'DOCS/THEORY.md', 'conformance/SPEC.md'] },
};

const args = process.argv.slice(2);
const from = args.includes('--from') ? resolve(args[args.indexOf('--from') + 1]) : null;
const wanted = new Map();
for (const [repo, { paths, edit }] of Object.entries(SOURCES)) {
  const dir = from ? join(from, repo) : fetchCommit(repo);
  const git = (...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', maxBuffer: 1 << 26 });
  for (const path of paths) {
    const files = git('ls-tree', '-r', '--name-only', PINS[repo], '--', path).split('\n').filter(Boolean);
    if (!files.length) throw new Error(`sync-vendor: ${repo} has no ${path} at ${PINS[repo]}`);
    for (const file of files) {
      const text = git('show', `${PINS[repo]}:${file}`);
      wanted.set(`${repo}/${file}`, edit ? edit(text) : text);
    }
  }
}
wanted.set('README.md', `# Copies

Written by \`scripts/sync-vendor.mjs\`. Do not edit here: change the repository that owns the file, then move the pin.

${Object.keys(SOURCES).map((repo) => `- [bodenberg/${repo}](https://github.com/bodenberg/${repo}) at \`${PINS[repo]}\``).join('\n')}
`);

if (args.includes('--check')) {
  const present = existsSync(vendor) ? readdirSync(vendor, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name).slice(vendor.length + 1).replaceAll('\\', '/')) : [];
  const wrong = [...[...wanted].filter(([f, t]) => !existsSync(join(vendor, f)) || readFileSync(join(vendor, f), 'utf8') !== t).map(([f]) => f),
    ...present.filter((f) => !wanted.has(f))];
  if (wrong.length) {
    console.error(`vendor/ differs from the pinned commits: ${wrong.join(', ')}`);
    process.exit(1);
  }
  console.log(`vendor/: ${wanted.size} files match the pinned commits`);
} else {
  rmSync(vendor, { recursive: true, force: true });
  for (const [f, t] of wanted) {
    mkdirSync(dirname(join(vendor, f)), { recursive: true });
    writeFileSync(join(vendor, f), t);
  }
  console.log(`vendor/: ${wanted.size} files written`);
}
