/** Every number this server gives. The formulas are the files in vendor/; nothing is computed in a second way here. */
import { UnitType } from '../vendor/appdimens-web/src/core/enums';
import { setMetrics } from '../vendor/appdimens-web/src/core/runtime';
import { spaceH, spaceSw, spaceW } from '../vendor/appdimens-web/src/core/space';
import { computeFactor, VARIANTS } from '../vendor/appdimens-web/src/core/strategy';
import { parseToken, type ParsedToken } from '../vendor/appdimens-web/src/core/tokens';
import { DEFAULT_CONFIG, resolveScaling, type ResolvedScaling, type ScalingConfig } from '../vendor/appdimens-web/src/custom/engine';
import { FORMULA_VARIABLES, ScalingExpression } from '../vendor/appdimens-web/src/custom/expression';
import { buildResizeStepsPx, findLargestFittingResizePx } from '../vendor/appdimens-web/src/resize';
import * as units from '../vendor/appdimens-web/src/units';
import { readCustomStrategies, strategyDef, STRATEGIES } from '../vendor/appdimens-plugin/src/core/scaling';
import { checkStrategies, strategyConfig } from '../vendor/appdimens-skills/tools/appdimens-kit/lib/custom.mjs';
import { metricsOf, snapshotOf, type Screen } from './screens';

export { STRATEGIES };

// ── Custom strategies ───────────────────────────────────────────────────────────────────────────────────────────────

export interface Strategies {
  configs: ReadonlyMap<string, ScalingConfig>;
  /** Used by `16cdp`, with no name after it. */
  defaultId?: string;
}
export interface Problem { path: string; message: string }

/** `formula` is the id of a strategy written as one text formula. */
export const FORMULA_ID = 'formula';

/** The parser quotes the whole formula, which can be long. */
const messageOf = (e: unknown) => {
  if (e instanceof RangeError && /call stack/i.test(e.message)) return 'nested too deeply';
  const message = e instanceof Error ? e.message : String(e);
  return message.length > 400 ? `${message.slice(0, 399)}…` : message;
};

/** Reads a strategies document and/or one formula. The engine decides what is valid; the schema only adds where the mistake is. */
export function readStrategies(json?: string, formula?: string): Strategies & { problems: Problem[] } {
  const configs = new Map<string, ScalingConfig>();
  const problems: Problem[] = [];
  let defaultId: string | undefined;
  if (json !== undefined) {
    try {
      const read = readCustomStrategies(json);
      read.strategies.forEach((config, id) => configs.set(id, config));
      defaultId = read.defaultId ?? (read.strategies.size === 1 ? [...read.strategies.keys()][0] : undefined);
    } catch (e) {
      const reason = { path: '/', message: messageOf(e) };
      let located: Problem[] = [];
      try {
        located = (checkStrategies(json) as { errors: Problem[] }).errors;
      } catch { /* the engine's reason is enough */ }
      problems.push(...(located.length ? located : [reason]));
    }
  }
  if (formula !== undefined) {
    try {
      configs.set(FORMULA_ID, { ...DEFAULT_CONFIG, formula: ScalingExpression.parse(formula, FORMULA_VARIABLES) });
      defaultId ??= FORMULA_ID;
    } catch (e) {
      problems.push({ path: 'formula', message: messageOf(e) });
    }
  }
  return { configs, ...(defaultId === undefined ? {} : { defaultId }), problems };
}

/** Same, for tools that cannot go on without them. */
export function needStrategies(json?: string, formula?: string): Strategies {
  const { problems, ...strategies } = readStrategies(json, formula);
  if (problems.length) throw new Error(`The custom strategies are not valid:\n${problems.map((p) => `${p.path}: ${p.message}`).join('\n')}`);
  return strategies;
}

export function resolveCustom(id: string, screen: Screen, strategies: Strategies): ResolvedScaling {
  // Declared strategies first, then the built-ins and presets every library has.
  return resolveScaling(strategies.configs.get(id) ?? (strategyConfig(id, strategies.configs) as ScalingConfig), snapshotOf(screen));
}

// ── Sizes written as text ───────────────────────────────────────────────────────────────────────────────────────────

type Size =
  | { type: 'token'; value: number; token: ParsedToken }
  | { type: 'space'; value: number; axis: 'W' | 'H' | 'Sw'; px: boolean }
  | { type: 'custom'; value: number; text: boolean; px: boolean; id: string };

const NUMBER = String.raw`(-?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?)`;
/** The exact shape of a name: the library remembers every one it is asked about, so nothing else reaches it. */
const TOKEN = new RegExp(`^${NUMBER}([a-z]{0,3}[shw](?:dp|sp|em)(?:[PL][hw])?(?:ia|a|i)?(?:Px)?)$`);
const SPACE = new RegExp(`^${NUMBER}space(Sw|W|H)(Px)?$`);
const CUSTOM = new RegExp(`^${NUMBER}(cdp|csp)(Px)?(?:-(.+))?$`);

export function parseSize(text: string, strategies: Strategies): Size {
  const t = text.trim();
  let m = SPACE.exec(t);
  if (m) return { type: 'space', value: Number(m[1]), axis: m[2] as 'W' | 'H' | 'Sw', px: m[3] !== undefined };
  m = CUSTOM.exec(t);
  if (m) {
    const id = m[4] ?? strategies.defaultId;
    if (id === undefined) throw new Error(`"${t}" does not say which strategy: write 16cdp-<id>, or pass strategies with a default, or a formula`);
    return { type: 'custom', value: Number(m[1]), text: m[2] === 'csp', px: m[3] !== undefined, id };
  }
  m = TOKEN.exec(t);
  const token = m && parseToken(m[2]!);
  if (!token) {
    throw new Error(`"${t}" is not an AppDimens size. Write a number and a name: 16sdp, 14ssp, 16asdp, 48hdpLw, 16sdpa, 50spaceW, 16cdp-brand. ` +
      'A name is [strategy prefix][s|h|w][dp|sp|em][Ph|Lh|Pw|Lw][a|i|ia][Px]');
  }
  return { type: 'token', value: Number(m![1]), token };
}

export interface Resolved {
  size: string;
  strategy: string;
  /** null when the formula gives no finite number. */
  value: number | null;
  /** What `value` is measured in: logical units (dp, pt, CSS px) or physical pixels, for names ending in Px. */
  unit: 'dp' | 'px';
  /** The same size in physical pixels. */
  px: number | null;
  /** Multiplier applied to the number that was written, before the font scale. Absent when it is a percentage. */
  factor?: number | null;
  /** Rules of a custom strategy that matched this screen. */
  rules?: string[];
}

const finite = (n: number): number | null => (Number.isFinite(n) ? n : null);

export function resolveSize(text: string, screen: Screen, strategies: Strategies, sensitivity: number | null = null): Resolved {
  const size = parseSize(text, strategies);
  let logical: number;
  let px = false;
  let extra: { strategy: string; factor?: number | null; rules?: string[] };
  switch (size.type) {
    case 'token': {
      const { token } = size;
      const variant = VARIANTS[token.slot >> 2]!;
      const factor = computeFactor(strategyDef(token.strategy)!, metricsOf(screen), variant.qualifier, variant.inverter,
        token.flags.includes('i'), token.flags.includes('a'), sensitivity);
      logical = size.value * factor * (token.kind === 'sp' ? screen.fontScale : 1);
      px = token.px;
      extra = { strategy: token.strategy, factor: finite(factor) };
      break;
    }
    case 'space':
      setMetrics(metricsOf(screen));
      logical = { W: spaceW, H: spaceH, Sw: spaceSw }[size.axis](size.value);
      px = size.px;
      extra = { strategy: 'percentage of the window' };
      break;
    case 'custom': {
      const r = resolveCustom(size.id, screen, strategies);
      logical = size.text ? r.scaleSpDp(size.value) : r.scale(size.value);
      px = size.px;
      extra = { strategy: `custom:${size.id}`, factor: finite(r.factor), rules: [...r.appliedRules] };
    }
  }
  const physical = logical * screen.density;
  return { size: text.trim(), value: finite(px ? physical : logical), unit: px ? 'px' : 'dp', px: finite(physical), ...extra };
}

// ── Physical units and fitting ──────────────────────────────────────────────────────────────────────────────────────

export const LENGTH_UNITS = ['mm', 'cm', 'inch', 'dp', 'sp', 'px'] as const;
export type LengthUnit = (typeof LENGTH_UNITS)[number];
export interface PhysicalScreen { ppi: number; density: number; fontScale: number }

const LIBRARY_UNIT = { mm: UnitType.MM, cm: UnitType.CM, inch: UnitType.INCH, dp: UnitType.DP, sp: UnitType.SP, px: UnitType.PX } as const;

/** The library keeps the screen in module state. Everything here is synchronous, so two calls cannot mix. */
function onPhysicalScreen<T>(s: PhysicalScreen, run: () => T): T {
  setMetrics({ screenWidthDp: 300, screenHeightDp: 533, density: s.density, fontScale: s.fontScale });
  const before = units.setPhysicalCalibration(s.ppi / s.density);
  try {
    return run();
  } finally {
    units.setPhysicalCalibration(before);
  }
}

/** One length in every unit. */
export function convertLength(value: number, unit: LengthUnit, s: PhysicalScreen): Record<LengthUnit, number> {
  return onPhysicalScreen(s, () => {
    const inDp = value * units.unitSizeInDp(LIBRARY_UNIT[unit]);
    return Object.fromEntries(LENGTH_UNITS.map((u) => [u, u === unit ? value : inDp / units.unitSizeInDp(LIBRARY_UNIT[u])])) as Record<LengthUnit, number>;
  });
}

/** Radius in dp of a circle given by its diameter or circumference. */
export function radiusOf(value: number, unit: LengthUnit, from: 'diameter' | 'circumference', s: PhysicalScreen): number {
  return onPhysicalScreen(s, () => (from === 'diameter' ? units.radiusFromDiameter : units.radiusFromCircumference)(value, LIBRARY_UNIT[unit]));
}

export function fitSize(min: number, max: number, step: number, limit: number): { value: number; count: number; first: number; last: number } {
  const steps = buildResizeStepsPx(min, max, step);
  return { value: findLargestFittingResizePx(steps, (x) => x <= limit), count: steps.length, first: steps[0]!, last: steps[steps.length - 1]! };
}
