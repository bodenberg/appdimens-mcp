// The shared AppDimens conformance cases, each one through a real call to a tool of the built server.
//
//   node scripts/conformance.mjs                      get the kit at the pinned commit and run every case
//   node scripts/conformance.mjs --kit <folder>       use the conformance/ folder of a checkout
//   node scripts/conformance.mjs <requests> <answers>  the adapter itself, started by the kit's run.py
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { fetchCommit } from './pins.mjs';

const args = process.argv.slice(2);
if (args.length !== 2 || args[0] === '--kit') {
  const kit = args[0] === '--kit' ? resolve(args[1]) : join(fetchCommit('appdimens'), 'conformance');
  const run = spawnSync('python3', [join(kit, 'run.py'), '--allow-unsupported', '--', process.execPath, fileURLToPath(import.meta.url)], { stdio: 'inherit' });
  if (run.error) throw run.error;
  process.exit(run.status ?? 1);
}

const PREFIX = { scaled: '', percent: 'p', power: 'pw', fluid: 'f', auto: 'a', diagonal: 'dg', fill: 'fl', fit: 'ft', interpolated: 'i', logarithmic: 'log', perimeter: 'pr', density: 'd' };
const AXIS = { SMALL_WIDTH: 's', WIDTH: 'w', HEIGHT: 'h' };
/** PH_TO_LW is written Lw after h: the first half is the side the name starts with, the second the one it turns into. */
const STARTS = { SMALL_WIDTH: 'SW', WIDTH: 'PW LW', HEIGHT: 'PH LH' };
function inverterOf({ inverter, qualifier }) {
  if (inverter === 'DEFAULT') return '';
  const [from, , to] = inverter.split('_');
  return STARTS[qualifier].includes(from) ? to[0] + to[1].toLowerCase() : null;
}
const flags = (a) => `${a.ignoreMultiWindow ? 'i' : ''}${a.aspectRatio ? 'a' : ''}`;
const screenOf = (s) => ({
  width: s.width, height: s.height, smallest_width: s.smallestWidth, density: s.density, font_scale: s.fontScale, landscape: s.landscape, multi_window: s.multiWindow, device: s.device,
});

const client = new Client({ name: 'appdimens-conformance', version: '1.0.0' });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL('../dist/main.mjs', import.meta.url)), '--no-files'] }));

async function call(name, input) {
  const r = await client.callTool({ name, arguments: input });
  if (r.isError) throw new Error(r.content[0].text);
  return r.structuredContent;
}
const sizes = async (names, a, more) => (await call('calculate_sizes', { sizes: names, screens: [screenOf(a.screen)], ...more })).results[0].sizes;

const OPS = {
  async factor(a) {
    const inverter = inverterOf(a);
    // The reference accepts an inverter of another side and ignores it. No AppDimens name can say that.
    if (inverter === null) return { unsupported: 'an inverter that does not belong to its side has no name' };
    const name = `1${PREFIX[a.strategy]}${AXIS[a.qualifier]}dp${inverter}${flags(a)}`;
    return { value: (await sizes([name], a, a.sensitivity === null ? {} : { sensitivity: a.sensitivity }))[0].factor };
  },
  async name(a) {
    return { value: (await sizes([`${a.base}${a.name}`], a))[0].value };
  },
  async size(a) {
    return { value: (await sizes([`${a.base}${PREFIX[a.strategy]}s${a.kind}${a.px ? 'Px' : ''}`], a))[0].value };
  },
  async space(a) {
    return { value: (await sizes([`${a.percent}space${{ SMALL_WIDTH: 'Sw', WIDTH: 'W', HEIGHT: 'H' }[a.axis]}`], a))[0].value };
  },
  async unit({ value, unit, to, ...a }) {
    return { value: (await call('convert_physical_units', { values: [value], unit, ppi: a.ppi, density: a.density, font_scale: a.fontScale })).lengths[0][to] };
  },
  async radius({ value, unit, from, ...a }) {
    return { value: (await call('convert_physical_units', { values: [value], unit, ppi: a.ppi, density: a.density, font_scale: a.fontScale })).lengths[0][`radius_if_${from}`] };
  },
  async resize({ min, max, step, limit }) {
    return { value: (await call('fit_size', { min, max, step, limit })).value };
  },
  async resizeSteps({ min, max, step }) {
    return (await call('fit_size', { min, max, step, limit: max })).candidates;
  },
  async expression(a) {
    const { valid } = await call('check_custom_strategies', { formula: a.formula });
    if (!valid) return { error: true };
    const { value } = (await sizes([`${a.base}cdp-formula`], a, { formula: a.formula }))[0];
    return value === null ? { nonFinite: true } : { value };
  },
  async document(a) {
    return { accepted: (await call('check_custom_strategies', { custom_strategies: a.document })).valid };
  },
  async custom(a) {
    const [dp, sp] = await sizes([`${a.base}cdp-${a.strategy}`, `${a.base}csp-${a.strategy}`], a, { custom_strategies: a.document });
    return { factor: dp.factor, dp: dp.value, spDp: sp.value, rules: dp.rules };
  },
};

const requests = readFileSync(args[0], 'utf8').trim().split('\n').map((line) => JSON.parse(line));
const answers = [];
for (const { id, op, in: input } of requests) {
  let answer;
  try {
    answer = await OPS[op](input);
  } catch (e) {
    answer = { failure: String(e.message) };
  }
  answers.push(JSON.stringify({ id, ...answer }));
}
writeFileSync(args[1], `${answers.join('\n')}\n`);
await client.close();
