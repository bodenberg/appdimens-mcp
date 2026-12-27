// Bundles src/ into dist/main.mjs. The npm dependencies stay outside, and so does the AppDimens kit: it finds its schemas
// next to itself, and check_project_files starts it as its own process.
import { chmodSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const at = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const outfile = at('dist/main.mjs');
rmSync(at('dist'), { recursive: true, force: true });
await build({
  entryPoints: [at('src/main.ts')],
  outfile, bundle: true, platform: 'node', format: 'esm', target: 'node20', packages: 'external', logLevel: 'warning',
  plugins: [{
    name: 'kit-stays-outside',
    setup(b) {
      b.onResolve({ filter: /appdimens-kit\/.*\.mjs$/ }, ({ path }) => ({ path: `../vendor/${path.slice(path.indexOf('appdimens-skills/'))}`, external: true }));
    },
  }],
});
chmodSync(outfile, 0o755);
