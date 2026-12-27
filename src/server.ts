/** The tools, resources and prompts that agents see. Each tool only reads: nothing is written anywhere. */
import { McpServer, type ToolCallback } from '@modelcontextprotocol/server';
import { loadSkills } from '@modelcontextprotocol/server/ext/skills/node';
import * as z from 'zod/v4';
import { version } from '../package.json';
import { BUILT_IN_SPECS, PRESET_SPECS } from '../vendor/appdimens-web/src/custom/engine';
import { validateConfig, validateIntents } from '../vendor/appdimens-skills/tools/appdimens-kit/lib/config.mjs';
import { axisLength, compareOverride, xmlBucket } from '../vendor/appdimens-skills/tools/appdimens-kit/lib/factors.mjs';
import { DOCS, KIT_TOOLS, LONG, readDoc, searchDocs, strategyTable, uriOf } from './docs';
import {
  convertLength, fitSize, FORMULA_ID, LENGTH_UNITS, needStrategies, radiusOf, readStrategies, resolveCustom, resolveSize, STRATEGIES, type Strategies,
} from './engine';
import { SKILLS } from './files';
import { CODE_PLATFORMS, convert, PLATFORMS, readTokens, WINDOW_PERCENT, writeTheme, type Conversion } from './platforms';
import { checkCode, checkFiles, inspectProject, type Finding } from './project';
import { CATALOG, looksLikePhysicalPx, readScreen, screenSchema, type Screen } from './screens';

export interface ServerOptions {
  /** Folders the file tools may read. Without any, those tools do not exist. */
  roots?: readonly string[];
}

// ── Shared parts of the schemas ─────────────────────────────────────────────────────────────────────────────────────

const MAX_TEXT = 400_000;
const text = (max = MAX_TEXT) => z.string().max(max);
const STRATEGY_IDS = STRATEGIES.map((s) => s.id);
const PLATFORM_IDS = PLATFORMS.map((x) => x.id) as [string, ...string[]];

const custom = {
  custom_strategies: text().optional().describe('Custom strategies of the project: the text of its strategies JSON file ({"version": 1, "strategies": […]}).'),
  formula: text(10_000).optional().describe(`One custom strategy written as a formula, such as "base * pow(sw / 360, 0.8)". Its id is "${FORMULA_ID}".`),
};
/** The screen a design was drawn on: a whole window, so it has no split-screen fields. */
const drawnOn = screenSchema.omit({ smallest_width: true, landscape: true, multi_window: true }).strict();
const baseScreen = drawnOn.describe('Screen the design was drawn on: the size of its screen frame in logical units, or a catalog id. Ask the user when it is not known; never assume one.');
const pixelsAreLogical = z.boolean().optional().describe('Set true only when a tall frame 640 or wider really is in logical units. Otherwise it is taken for physical pixels and refused.');
const strategyId = z.string().max(200);
const numbers = z.number().min(-1e6).max(1e6);

const screenOut = z.object({ name: z.string(), width: z.number(), height: z.number() });
const findingOut = z.object({ line: z.number(), col: z.number(), severity: z.enum(['error', 'warning']), rule: z.string(), message: z.string() });

const leftOut = z.number().describe('Findings not shown, to keep the answer short.');

const READS = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

// ── Writing results ─────────────────────────────────────────────────────────────────────────────────────────────────

const n4 = (n: number | null | undefined) => (n === null || n === undefined ? 'not a finite number' : String(Math.round(n * 1e4) / 1e4 || 0));
const cell = (v: unknown) => String(v ?? '').replace(/[\\|]/g, '\\$&').replace(/\s*\n\s*/g, ' ');
const table = (head: string[], rows: unknown[][]) => [head, head.map(() => '---'), ...rows].map((r) => `| ${r.map(cell).join(' | ')} |`).join('\n');
const sizeOf = (s: { width: number; height: number }) => `${s.width}×${s.height}`;
/** Names shown once, with the size when the name does not say it. */
const nameOf = (s: { name: string; width: number; height: number }) => (s.name === sizeOf(s) ? s.name : `${s.name} (${sizeOf(s)})`);

/** For clients that show only the text, it holds the same answer as the structured result. */
const answer = <T extends object>(structuredContent: T, ...parts: (string | false | undefined)[]) =>
  ({ structuredContent: structuredContent as T & Record<string, unknown>, content: [{ type: 'text' as const, text: parts.filter(Boolean).join('\n\n') }] });

const finite = (n: number) => (Number.isFinite(n) ? n : null);
const outScreen = ({ name, width, height }: Screen) => ({ name, width, height });

function readBase(input: z.output<typeof drawnOn>, logical?: boolean): Screen {
  const base = readScreen(input);
  if (logical !== true && looksLikePhysicalPx(base) && !(input.width === undefined && input.height === undefined)) {
    throw new Error(`${sizeOf(base)} looks like physical pixels, and AppDimens works in logical units (dp, pt, CSS px). Divide the frame and its sizes by the density: ` +
      `at 2.625 it is ${n4(base.width / 2.625)}×${n4(base.height / 2.625)}, at 3 it is ${n4(base.width / 3)}×${n4(base.height / 3)}. Ask the user which density the design uses. ` +
      'If the frame really is that large in logical units, pass logical_units: true.');
  }
  return base;
}

/** What a written size gives on a screen. Android XML has one folder per width, so it moves in steps. */
function onScreen(size: string, base: number, screen: Screen, c: Conversion, strategies: Strategies): number | null {
  if (c.platform !== 'android-xml' || c.strategy === WINDOW_PERCENT) return resolveSize(size, screen, strategies).value;
  return (base * xmlBucket(axisLength(screen, c.axis), c.axis) / 300) * (c.kind === 'text' ? screen.fontScale : 1);
}

/** Findings shown in one answer. More would fill the context of the agent, and the first ones say what to do. */
const MOST_FINDINGS = 300;
const findingLines = (list: readonly Finding[]) => list.map((f) => `- ${f.line}:${f.col} ${f.severity} [${f.rule}] ${f.message}`).join('\n');
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const totals = (list: readonly Finding[]) => ({ errors: list.filter((f) => f.severity === 'error').length, warnings: list.filter((f) => f.severity === 'warning').length });

const parseJson = (content: string): unknown => {
  try {
    return JSON.parse(content);
  } catch (e) {
    throw new Error(`Not valid JSON: ${(e as Error).message}`);
  }
};

// ── What agents read first ──────────────────────────────────────────────────────────────────────────────────────────

export const INSTRUCTIONS = [
  'AppDimens makes sizes follow the screen: `16.sdp` is 16 on a 300-unit wide window and grows with it. The same names and numbers exist for Android, Apple, Flutter, React Native, web, .NET, Qt, GTK, LVGL, Roku, Python, PHP, Rust, Go, HarmonyOS and games.',
  'To turn a design into code: 1) find the base screen, the frame the design was drawn on, in logical units, and ask the user if it is unclear; 2) convert_design_sizes (or convert_design_tokens for a token file) gives the numbers to write; 3) read_doc with the skill of the platform (skill/appdimens-android, skill/appdimens-web…) before writing code; 4) check_code on what was written; 5) calculate_sizes to see it on other screens.',
  'Never copy a drawn size into the code as it is, and never work the numbers out by hand: these tools use the same formulas as the libraries.',
  'Fixed on purpose: hairlines, borders and elevation. describe_appdimens explains strategies, names, screens and platforms.',
  KIT_TOOLS,
].join('\n\n');

const skills = await loadSkills(SKILLS);

export function createServer({ roots = [] }: ServerOptions = {}): McpServer {
  const server = new McpServer({ name: 'appdimens', title: 'AppDimens', version, websiteUrl: 'https://github.com/bodenberg/appdimens-mcp' },
    { instructions: INSTRUCTIONS, extensions: [skills], maxToolInputElements: 20_000 });

  function tool<I extends z.ZodObject, O extends z.ZodObject>(name: string, title: string, description: string, inputSchema: I, outputSchema: O, run: ToolCallback<I, O>) {
    server.registerTool(name, { title, description, inputSchema, outputSchema, annotations: { title, ...READS } }, (async (input: never, context: never) => {
      try {
        return await (run as (i: never, c: never) => unknown)(input, context);
      } catch (e) {
        throw e instanceof RangeError && /call stack/i.test(e.message) ? new Error('The input is nested too deeply') : e;
      }
    }) as unknown as ToolCallback<I>);
  }

  tool('describe_appdimens', 'Describe AppDimens',
    'Lists what AppDimens offers. Topics: strategies (ways a size grows, and when to use each), names (how to read and write names such as 16asdp or 48hdpLw), ' +
    'screens (catalog of phones, tablets, desktops, TVs and design-tool frames), platforms (library, install line and skill of each), custom_strategies (ready-made ones and how to write your own).',
    z.object({
      topic: z.enum(['strategies', 'names', 'screens', 'platforms', 'custom_strategies']),
      filter: z.string().max(100).optional().describe('Only entries containing this text, such as "ipad" or "flutter".'),
    }).strict(),
    z.object({ topic: z.string(), entries: z.array(z.record(z.string(), z.unknown())) }),
    ({ topic, filter }) => {
      const all = CATALOG_OF[topic]();
      const wanted = filter?.trim().toLowerCase();
      const entries = wanted ? all.entries.filter((e) => JSON.stringify(e).toLowerCase().includes(wanted)) : all.entries;
      const head = [...new Set(entries.flatMap((e) => Object.keys(e)))];
      return answer({ topic, entries }, entries.length ? table(head, entries.map((e) => head.map((h) => (typeof e[h] === 'object' && e[h] ? JSON.stringify(e[h]) : e[h])))) : `Nothing contains "${filter}".`, all.note);
    });

  tool('calculate_sizes', 'Calculate sizes on screens',
    'Computes AppDimens sizes on one or more screens, with the formulas of the libraries. Sizes are written as number + name: 16sdp, 14ssp, 16asdp, 48hdpLw, 16sdpa, 50spaceW, 16sdpPx, or 16cdp-brand for a custom strategy.',
    z.object({
      sizes: z.array(z.string().max(200)).min(1).max(200).describe('Such as ["16sdp", "14assp"].'),
      screens: z.array(screenSchema).min(1).max(20),
      sensitivity: z.number().min(-1000).max(1000).optional().describe('Strength of the aspect ratio for names ending in a. Default: the one of the libraries.'),
      ...custom,
    }).strict(),
    z.object({
      results: z.array(z.object({
        screen: screenOut,
        sizes: z.array(z.object({
          size: z.string(), strategy: z.string(),
          value: z.number().nullable().describe('In `unit`. Text includes the font scale of the screen. Null: not a finite number.'),
          unit: z.enum(['dp', 'px']), px: z.number().nullable().describe('In physical pixels.'),
          factor: z.number().nullable().optional(), rules: z.array(z.string()).optional().describe('Rules of a custom strategy that matched.'),
        })),
      })),
    }),
    ({ sizes, screens, sensitivity, custom_strategies, formula }) => {
      const strategies = needStrategies(custom_strategies, formula);
      const on = screens.map(readScreen);
      const results = on.map((s) => ({ screen: outScreen(s), sizes: sizes.map((size) => resolveSize(size, s, strategies, sensitivity ?? null)) }));
      const rules = results.flatMap((r) => r.sizes.filter((x) => x.rules?.length).map((x) => `${x.size} on ${r.screen.name}: ${x.rules!.join(', ')}`));
      return answer({ results },
        table(['size', ...on.map(nameOf)], sizes.map((size, i) => [size, ...results.map((r) => `${n4(r.sizes[i]!.value)}${r.sizes[i]!.unit === 'px' ? ' px' : ''}`)])),
        'Logical units (dp, pt, CSS px), except where px is written.', rules.length > 0 && `Rules that matched: ${rules.join('; ')}`);
    });

  tool('convert_design_sizes', 'Convert drawn sizes into code',
    'Turns sizes measured in a design into the numbers to write in code, so that the base screen shows exactly what was drawn and other screens follow the strategy. ' +
    'Gives the code of a platform when asked. Do not convert hairlines, borders or elevation.',
    z.object({
      values: z.array(numbers).min(1).max(200).describe('Sizes as drawn, such as [8, 16, 24].'),
      base_screen: baseScreen,
      kind: z.enum(['layout', 'text']).optional().describe('text for font sizes. Default layout.'),
      strategy: strategyId.optional().describe(`${STRATEGY_IDS.join(', ')}, custom:<id>, or ${WINDOW_PERCENT} (literal percentage of the window). Default: auto, scaled for android-xml, or the custom strategy when one is given.`),
      axis: z.enum(['s', 'w', 'h']).optional().describe('Side of the window to follow: smallest (default), width or height.'),
      aspect_ratio: z.boolean().optional().describe('Also follow the aspect ratio (names ending in a). Default false.'),
      platform: z.enum(PLATFORM_IDS).optional().describe('Also write the code for this platform.'),
      pixels_per_unit: z.number().positive().max(100).optional().describe('For values measured on an image exported at 2x, 3x…: they are divided by it. The base screen stays in logical units. Default 1.'),
      round_to: z.number().positive().max(100).optional().describe('Step of the numbers to write. Default 0.01, or 1 where the platform takes only whole numbers.'),
      check_on: z.array(screenSchema).max(10).optional().describe('Screens on which to show the result.'),
      logical_units: pixelsAreLogical,
      ...custom,
    }).strict(),
    z.object({
      base_screen: screenOut, strategy: z.string(),
      sizes: z.array(z.object({
        drawn: z.number(), write: z.number().describe('The number to write.'), size: z.string().describe('Name used by calculate_sizes.'),
        on_base: z.number().describe('What it gives on the base screen.'), code: z.string().nullable().describe('Null when no platform was asked for, or it has no direct call for this.'),
        on_screens: z.array(z.number().nullable()).optional().describe('In the order of check_on.'),
      })),
      notes: z.array(z.string()),
    }),
    (a) => {
      if (a.platform === 'games') {
        throw new Error('In games the interface is sized in pixels of a reference resolution, so the drawn number is already the one to write: at 1920×1080, a 48 px button is 48. ' +
          'Pass the reference resolution to AppDimens Games and write the drawn numbers. See read_doc skill/appdimens-games.');
      }
      const strategies = needStrategies(a.custom_strategies, a.formula);
      const base = readBase(a.base_screen, a.logical_units);
      const c: Conversion = {
        strategy: a.strategy ?? (strategies.defaultId !== undefined ? `custom:${strategies.defaultId}` : a.platform === 'android-xml' ? 'scaled' : 'auto'),
        axis: a.axis ?? 's', aspect: a.aspect_ratio ?? false, kind: a.kind ?? 'layout', platform: a.platform, step: a.round_to,
      };
      const on = (a.check_on ?? []).map(readScreen);
      const sizes = a.values.map((drawn) => {
        const r = convert(drawn / (a.pixels_per_unit ?? 1), c, base, strategies.configs);
        return { drawn, write: r.base, size: r.size, on_base: r.on_base, code: r.code, ...(on.length ? { on_screens: on.map((s) => onScreen(r.size, r.base, s, c, strategies)) } : {}) };
      });
      const notes: string[] = [];
      const platform = PLATFORMS.find((x) => x.id === a.platform);
      if (platform && sizes.some((s) => s.code === null)) notes.push(`${platform.label} has no direct call for some of these: see read_doc skill/${platform.skill}.`);
      if (c.kind === 'text' && base.fontScale !== 1) notes.push(`The base screen has a font scale of ${base.fontScale}, so text was also divided by it.`);
      const off = sizes.filter((s) => Math.abs(s.on_base - s.drawn / (a.pixels_per_unit ?? 1)) > 0.5);
      if (off.length) notes.push(`More than half a unit away from the design because of the rounding: ${off.map((s) => s.drawn).join(', ')}.`);
      return answer({ base_screen: outScreen(base), strategy: c.strategy, sizes, notes },
        `Base screen ${nameOf(base)}, strategy ${c.strategy}, ${c.kind}.`,
        table(['drawn', 'write', ...(platform ? ['code'] : []), 'on the base screen', ...on.map(nameOf)],
          sizes.map((s) => [s.drawn, s.size, ...(platform ? [s.code ?? 'none'] : []), n4(s.on_base), ...(s.on_screens ?? []).map(n4)])),
        notes.join('\n'));
    });

  tool('convert_design_tokens', 'Convert a design token file into a theme',
    'Reads a design token file (W3C/DTCG, Tokens Studio, Style Dictionary, Figma variables, Pencil, or CSS/SCSS variables) and writes the theme file of a platform with AppDimens sizes. ' +
    'Colors, weights and other tokens that are not sizes are listed apart.',
    z.object({
      content: text().describe('The text of the token file.'),
      format: z.enum(['json', 'css', 'scss', 'less']).optional().describe('Default json.'),
      platform: z.enum(CODE_PLATFORMS),
      base_screen: baseScreen,
      mode: z.string().max(200).optional().describe('Mode or theme of the file to read, when it has more than one.'),
      strategy: strategyId.optional().describe('For spacing and radii: as in convert_design_sizes. Default auto, or scaled for android-xml.'),
      text_strategy: strategyId.optional().describe('For font sizes. Default: the same as strategy.'),
      pixels_per_rem: z.number().positive().max(1000).optional().describe('Default 16.'),
      logical_units: pixelsAreLogical,
      custom_strategies: custom.custom_strategies,
    }).strict(),
    z.object({
      format: z.string(), modes: z.array(z.string()), base_screen: screenOut,
      theme: z.object({ file: z.string(), text: z.string() }).nullable().describe('Null for platforms without a theme writer: use the code of each token.'),
      tokens: z.array(z.object({ name: z.string(), kind: z.enum(['space', 'radius', 'text', 'fixed']), drawn: z.number(), size: z.string().nullable(), code: z.string().nullable() })),
      skipped: z.array(z.object({ name: z.string(), reason: z.string() })),
      problems: z.array(z.string()),
    }),
    (a) => {
      const strategies = needStrategies(a.custom_strategies);
      const base = readBase(a.base_screen, a.logical_units);
      const layout = a.strategy ?? (strategies.defaultId !== undefined ? `custom:${strategies.defaultId}` : a.platform === 'android-xml' ? 'scaled' : 'auto');
      const textStrategy = a.text_strategy ?? layout;
      if ([layout, textStrategy].includes(WINDOW_PERCENT)) throw new Error(`${WINDOW_PERCENT} is for single sizes: use convert_design_sizes`);
      const read = readTokens(a.content, { ext: `.${a.format ?? 'json'}`, mode: a.mode, rem: a.pixels_per_rem ?? 16 });
      const tokens = read.tokens.map((t) => {
        if (t.kind === 'fixed' || t.value === 0) return { name: t.name, kind: t.kind, drawn: t.value, size: null, code: null };
        const isText = t.kind === 'text';
        const r = convert(t.value, { strategy: isText ? textStrategy : layout, axis: 's', aspect: false, kind: isText ? 'text' : 'layout', platform: a.platform }, base, strategies.configs);
        return { name: t.name, kind: t.kind, drawn: t.value, size: r.size, code: r.code };
      });
      const written = tokens.length ? writeTheme(read.tokens, a.platform, layout, textStrategy, a.custom_strategies, base) : null;
      const problems = [
        ...(tokens.length ? [] : ['The file has no size that could be converted.']),
        ...(written?.clashes.length ? [`These names are repeated after conversion, rename them in the design: ${written.clashes.join(', ')}`] : []),
        ...(written?.missing.length ? [`This platform has no direct call for: ${written.missing.join(', ')}`] : []),
      ];
      const skipped = read.skipped.map(({ name, reason }) => ({ name, reason }));
      return answer({ format: read.format, modes: read.modes, base_screen: outScreen(base), theme: written && { file: written.file, text: written.text }, tokens, skipped, problems },
        `${read.format}: ${count(tokens.length, 'size')} converted from ${nameOf(base)}, ${count(skipped.length, 'token')} left out.${read.modes.length > 1 ? ` Modes: ${read.modes.join(', ')}.` : ''}`,
        written ? `${written.file}\n\`\`\`\n${written.text}\`\`\`` : tokens.length > 0 && table(['token', 'drawn', 'code'], tokens.map((t) => [t.name, t.drawn, t.code ?? 'fixed'])),
        problems.join('\n'), skipped.length > 0 && `Left out:\n${skipped.map((s) => `- ${s.name}: ${s.reason}`).join('\n')}`);
    });

  tool('compare_tablet_override', 'Compare tablet sizes with AppDimens',
    'For projects with separate tablet sizes (values-sw600dp, isTablet ? 32 : 16, media queries): says, for each pair, whether AppDimens already gives the tablet size, so the override can be deleted, or it is a real design decision to keep.',
    z.object({
      sizes: z.array(z.object({ name: z.string().max(200).optional(), phone: numbers, tablet: numbers }).strict()).min(1).max(200),
      phone_screen: drawnOn.describe('Phone the phone sizes were made for.'),
      tablet_screen: drawnOn.describe('Tablet the tablet sizes were made for.'),
      strategy: z.enum(STRATEGY_IDS as [string, ...string[]]).optional().describe('Default auto, or scaled with android_xml.'),
      axis: z.enum(['s', 'w', 'h']).optional(),
      android_xml: z.boolean().optional().describe('The sizes are Android XML resources, which only have the scaled strategy.'),
      tolerance: z.number().min(0).max(1).optional().describe('Relative difference still taken for the same size. Default 0.1.'),
    }).strict(),
    z.object({
      strategy: z.string(),
      sizes: z.array(z.object({
        name: z.string().optional(), write: z.number().describe('Number to write for both.'), tablet_now: z.number(), tablet_with_appdimens: z.number(),
        verdict: z.enum(['delete_override', 'keep_override']), write_on_tablet: z.number().nullable().describe('Number to write in the tablet rule, when it is kept.'),
      })),
    }),
    (a) => {
      const xml = a.android_xml ?? false;
      const strategy = a.strategy ?? (xml ? 'scaled' : 'auto');
      if (xml && strategy !== 'scaled') throw new Error('Android XML resources only exist for the scaled strategy');
      const phone = readScreen(a.phone_screen);
      const tablet = readScreen(a.tablet_screen);
      const sizes = a.sizes.map((s) => {
        const r = compareOverride({ phoneValue: s.phone, tabletValue: s.tablet, phone, tablet, strategy, axis: a.axis ?? 's', xml, tolerance: a.tolerance ?? 0.1, rounding: xml ? 1 : 0.01 } as never) as
          { base: number; strategyOnTablet: number; override: number; verdict: string; adaptBase: number };
        const keep = r.verdict === 'keep-as-adapt';
        return { ...(s.name === undefined ? {} : { name: s.name }), write: r.base, tablet_now: r.override, tablet_with_appdimens: r.strategyOnTablet,
          verdict: keep ? 'keep_override' as const : 'delete_override' as const, write_on_tablet: keep ? r.adaptBase : null };
      });
      return answer({ strategy, sizes }, `Strategy ${strategy}, from ${nameOf(phone)} to ${nameOf(tablet)}.`,
        table(['size', 'write', 'tablet now', 'tablet with AppDimens', 'verdict'], sizes.map((s, i) => [s.name ?? a.sizes[i]!.phone, n4(s.write), n4(s.tablet_now), n4(s.tablet_with_appdimens),
          s.write_on_tablet === null ? 'delete the override' : `keep it, writing ${n4(s.write_on_tablet)}`])));
    });

  tool('convert_physical_units', 'Convert physical units',
    'Converts lengths between millimetres, centimetres, inches, dp, sp and physical pixels on a display with a known pixel density, and gives the radius of a circle from its diameter or circumference.',
    z.object({
      values: z.array(numbers).min(1).max(200),
      unit: z.enum(LENGTH_UNITS),
      ppi: z.number().positive().max(10_000).describe('Physical pixels per inch of the display.'),
      density: z.number().positive().max(100).optional().describe('Physical pixels per logical unit. Default ppi ÷ 160.'),
      font_scale: z.number().positive().max(100).optional().describe('Default 1.'),
    }).strict(),
    z.object({
      density: z.number(),
      lengths: z.array(z.object({
        ...(Object.fromEntries(LENGTH_UNITS.map((u) => [u, z.number()])) as Record<(typeof LENGTH_UNITS)[number], z.ZodNumber>),
        radius_if_diameter: z.number().describe('dp'), radius_if_circumference: z.number().describe('dp'),
      })),
    }),
    ({ values, unit, ppi, density = ppi / 160, font_scale: fontScale = 1 }) => {
      const s = { ppi, density, fontScale };
      const lengths = values.map((v) => ({ ...convertLength(v, unit, s), radius_if_diameter: radiusOf(v, unit, 'diameter', s), radius_if_circumference: radiusOf(v, unit, 'circumference', s) }));
      return answer({ density, lengths }, table([...LENGTH_UNITS, 'radius in dp, as a diameter', 'as a circumference'],
        lengths.map((l) => [...LENGTH_UNITS.map((u) => n4(l[u])), n4(l.radius_if_diameter), n4(l.radius_if_circumference)])));
    });

  tool('fit_size', 'Fit a size in a space',
    'Finds the largest size of a range that fits a limit, stepping as the auto-resize of the libraries does. For text, first find how large each size draws, then pass the largest size that is allowed as the limit.',
    z.object({
      min: z.number().min(0).max(1e6), max: z.number().min(0).max(1e6),
      step: numbers.optional().describe('Default 1. Zero or less leaves only the smallest size.'),
      limit: z.number().min(-1e6).max(1e6).describe('Largest size that fits.'),
    }).strict(),
    z.object({
      value: z.number().describe('0 when nothing fits.'), fits: z.boolean(),
      candidates: z.object({ count: z.number(), first: z.number(), last: z.number() }),
    }),
    ({ min, max, step = 1, limit }) => {
      const { value, ...candidates } = fitSize(min, max, step, limit);
      const fits = candidates.first <= limit;
      const cut = candidates.count > 1 && candidates.last + step <= max && 'The libraries stop at 4096 sizes: use a larger step to reach the maximum.';
      return answer({ value, fits, candidates }, fits ? `${n4(value)}, out of ${count(candidates.count, 'candidate')} from ${n4(candidates.first)} to ${n4(candidates.last)}.`
        : `Nothing fits: even the smallest, ${n4(candidates.first)}, is over ${n4(limit)}.`, cut);
    });

  tool('check_custom_strategies', 'Check custom strategies',
    'Checks a custom strategies JSON or a formula with the parser every AppDimens library uses, says where the mistakes are, and shows what each strategy gives on the screens passed.',
    z.object({
      ...custom,
      screens: z.array(screenSchema).max(20).optional().describe('Screens on which to show each strategy.'),
      base: numbers.optional().describe('Size to show. Default 16.'),
    }).strict(),
    z.object({
      valid: z.boolean(), problems: z.array(z.object({ path: z.string(), message: z.string() })),
      default_strategy: z.string().optional(), strategies: z.array(z.string()),
      results: z.array(z.object({ strategy: z.string(), screen: screenOut, factor: z.number().nullable(), value: z.number().nullable(), text_value: z.number().nullable(), rules: z.array(z.string()), explanation: z.string() })),
    }),
    ({ custom_strategies, formula, screens = [], base = 16 }) => {
      if (custom_strategies === undefined && formula === undefined) throw new Error('Pass custom_strategies, formula or both');
      const read = readStrategies(custom_strategies, formula);
      const ids = [...read.configs.keys()];
      const on = screens.map(readScreen);
      if (ids.length * on.length > 1000) throw new Error(`${ids.length} strategies on ${on.length} screens are too many to show: pass fewer screens`);
      const results = ids.flatMap((strategy) => on.map((s) => {
        const r = resolveCustom(strategy, s, read);
        return { strategy, screen: outScreen(s), factor: finite(r.factor), value: finite(r.scale(base)), text_value: finite(r.scaleSpDp(base)), rules: [...r.appliedRules], explanation: r.explain(strategy) };
      }));
      const valid = read.problems.length === 0;
      return answer({ valid, problems: read.problems, ...(read.defaultId === undefined ? {} : { default_strategy: read.defaultId }), strategies: ids, results },
        valid ? `Valid: ${ids.join(', ') || 'no strategies'}.` : `Not valid:\n${read.problems.map((x) => `- ${x.path}: ${x.message}`).join('\n')}`,
        results.length > 0 && table(['strategy', 'screen', 'factor', `${base} becomes`, `text of ${base}`, 'rules'], results.map((r) => [r.strategy, nameOf(r.screen), n4(r.factor), n4(r.value), n4(r.text_value), r.rules.join(', ')])));
    });

  tool('check_config', 'Check a project or layout file',
    'Checks an appdimens.config.json (decisions of a project: platforms, base screen, strategies) or a layout intent sheet against its schema. The schemas are in read_doc: schema/appdimens.config and schema/layout-intent.',
    z.object({ kind: z.enum(['project_config', 'layout_intent']), content: text().describe('The JSON text.') }).strict(),
    z.object({ valid: z.boolean(), problems: z.array(z.object({ path: z.string(), message: z.string() })) }),
    ({ kind, content }) => {
      const data = parseJson(content);
      const problems = (kind === 'project_config' ? validateConfig(data as never) : validateIntents(data as never)) as { path: string; message: string }[];
      const list = problems.map(({ path, message }) => ({ path, message }));
      const file = kind === 'project_config' && (data as { customStrategies?: { file?: string } } | null)?.customStrategies?.file;
      return answer({ valid: list.length === 0, problems: list }, list.length ? `Not valid:\n${list.map((x) => `- ${x.path}: ${x.message}`).join('\n')}` : 'Valid.',
        file ? `It names ${file}, which was not read: check its text with check_custom_strategies.` : undefined);
    });

  tool('check_code', 'Check code that uses AppDimens',
    'Checks code sent as text: raw sizes that will not follow the screen, wrong units, missing imports and obsolete names. For Kotlin, Swift, Dart, React Native, CSS, HTML and JSX, Android XML, XAML and C#. ' +
    'It reads text, not the build: compile and test as usual.',
    z.object({
      code: text(),
      file_name: z.string().min(1).max(400).describe('Such as HomeScreen.kt, home.css or res/layout/home.xml: it says which language it is.'),
      react_native: z.boolean().optional().describe('For .js, .jsx, .ts and .tsx: it is React Native, not web.'),
      config: text(200_000).optional().describe('Text of the appdimens.config.json of the project: its base screen and strategy make the suggestions exact.'),
    }).strict(),
    z.object({ language: z.string().nullable(), errors: z.number(), warnings: z.number(), findings: z.array(findingOut), left_out: leftOut }),
    ({ code, file_name, react_native, config }) => {
      const contract = config === undefined ? null : parseJson(config) as Record<string, unknown>;
      const bad = contract === null ? [] : validateConfig(contract as never) as { path: string; message: string }[];
      if (bad.length) throw new Error(`The config is not valid:\n${bad.map((x) => `${x.path}: ${x.message}`).join('\n')}`);
      const { language, findings: all, skipped } = checkCode(code, file_name, contract, react_native ?? false);
      const findings = all.slice(0, MOST_FINDINGS);
      const left_out = all.length - findings.length;
      return answer({ language, ...totals(all), findings, left_out }, language === null
        ? `There are no checks for ${file_name}. Checked: .kt, .swift, .dart, .js, .jsx, .ts, .tsx, .css, .scss, .html, .vue, .svelte, .xml inside res/, .xaml, .cs.`
        : findings.length ? `${language}: ${count(totals(all).errors, 'error')}, ${count(totals(all).warnings, 'warning')}.\n${findingLines(findings)}` : `${language}: nothing to change.`,
      left_out > 0 && `${left_out} more not shown.`, language !== null && skipped > 0 && `${count(skipped, 'line')} too long to be written by hand, so not checked.`);
    });

  if (roots.length) {
    const allowed = `Allowed folders: ${roots.join(', ')}.`;
    tool('check_project_files', 'Check files of a project',
      `Same checks as check_code on files or folders of the project, using its appdimens.config.json and build files. ${allowed}`,
      z.object({
        paths: z.array(z.string().min(1).max(4096)).min(1).max(100).describe('Files or folders, relative to the allowed folder or absolute.'),
        all_projects: z.boolean().optional().describe('Also check code that does not use AppDimens yet, to see what would change. Default false.'),
      }).strict(),
      z.object({
        checked: z.number(), errors: z.number(), warnings: z.number(),
        files: z.array(z.object({ file: z.string(), language: z.string(), findings: z.array(findingOut) })).describe('Files with something to change.'),
        left_out: leftOut,
      }),
      async ({ paths, all_projects }) => {
        const results = await checkFiles(paths, roots, all_projects ?? false);
        const all = results.flatMap((f) => f.findings);
        let room = MOST_FINDINGS;
        const files = results.map((f) => {
          const findings = f.findings.slice(0, room);
          room -= findings.length;
          return { ...f, findings };
        }).filter((f) => f.findings.length);
        const left_out = all.length - (MOST_FINDINGS - room);
        return answer({ checked: results.length, ...totals(all), files, left_out },
          results.length === 0 ? 'No file was checked: either there is no code of a known language there, or the project does not use AppDimens (pass all_projects to check it anyway).'
            : `${count(results.length, 'file')} checked: ${count(totals(all).errors, 'error')}, ${count(totals(all).warnings, 'warning')}.`,
          files.map((f) => `${f.file}\n${findingLines(f.findings)}`).join('\n\n'), left_out > 0 && `${left_out} more not shown: check fewer files at a time.`);
      });

    const entry = z.record(z.string(), z.unknown());
    tool('inspect_project', 'Inspect a project',
      `Finds out what a project uses: AppDimens libraries and platforms, design files and tokens, and which screen its design seems to be drawn on. ${allowed}`,
      z.object({ path: z.string().max(4096).optional().describe('Folder to inspect. Default: the allowed folder.') }).strict(),
      z.object({
        declared: z.array(entry).describe('Targets of its appdimens.config.json.'), targets: z.array(entry).describe('Found in its build files.'),
        design_sources: z.array(entry), base_screens: z.array(entry).describe('Guesses, most likely first. Confirm with the user.'),
      }),
      async ({ path = '.' }) => {
        const r = await inspectProject(path, roots);
        const list = (title: string, lines: string[]) => `${title}: ${lines.length ? `\n${lines.map((l) => `- ${l}`).join('\n')}` : 'none found'}`;
        return answer(r,
          r.declared.length > 0 && list('Declared in appdimens.config.json', r.declared.map((t) => `${t.platform}: ${t.library}`)),
          list('Platforms found', r.targets.map((t) => `${t.platform}: ${t.library} (${t.evidence})`)),
          list('Design files', r.design_sources.map((s) => `${s.path}: ${s.source}. ${s.note}`)),
          list('Possible base screens, to confirm with the user', r.base_screens.map((b) => `${b.width}${'height' in b ? `×${b.height}` : ' wide'}, ${Math.round(b.share * 100)}% of the evidence (${b.evidence.join(', ')})${b.devices.length ? `, like ${b.devices.join(', ')}` : ''}`)));
      });
  }

  tool('search_docs', 'Search the AppDimens guides',
    'Searches the guides, the platform skills and the schemas, in English. Returns the best sections; open one with read_doc.',
    z.object({ query: z.string().min(1).max(500), limit: z.number().int().min(1).max(20).optional().describe('Default 6.') }).strict(),
    z.object({ results: z.array(z.object({ id: z.string(), title: z.string(), section: z.string(), excerpt: z.string() })) }),
    ({ query, limit = 6 }) => {
      const results = searchDocs(query, limit);
      return answer({ results }, results.length ? results.map((r) => `- ${r.id}, section "${r.section}"\n  ${r.excerpt}`).join('\n') : `Nothing about "${query}". The guides are in English; read_doc without an id lists them.`);
    });

  tool('read_doc', 'Read a guide or skill',
    `Reads a guide, a skill or a schema. Without an id, lists them. Documents over ${LONG} characters give their sections first: ask for one of them.`,
    z.object({ id: z.string().max(200).optional().describe('Such as guide, platforms or skill/appdimens-android.'), section: z.string().max(300).optional().describe('Heading to read, with what is under it.') }).strict(),
    z.object({
      documents: z.array(z.object({ id: z.string(), title: z.string(), description: z.string() })).optional(),
      id: z.string().optional(), title: z.string().optional(), text: z.string().optional(), sections: z.array(z.string()).optional(), note: z.string().optional(),
    }),
    ({ id, section }) => {
      if (id === undefined) {
        const documents = DOCS.map((d) => ({ id: d.id, title: d.title, description: d.description }));
        return answer({ documents }, documents.map((d) => `- ${d.id}: ${d.description}`).join('\n'));
      }
      const { doc, text: body, outline } = readDoc(id, section);
      const note = doc.kind === 'skill' && /cli\.mjs/.test(body) ? KIT_TOOLS : undefined;
      return answer({ id: doc.id, title: doc.title, text: body, ...(outline ? { sections: outline.map((s) => s.trim()) } : {}), ...(note ? { note } : {}) },
        note, body, outline && `This document is long. Ask for one of its sections:\n${outline.map((s) => `- ${s}`).join('\n')}`);
    });

  // ── Resources: the same documents, for clients that let people attach them. The extension serves the skills ─────

  for (const doc of DOCS.filter((d) => d.kind !== 'skill')) {
    server.registerResource(doc.id, uriOf(doc), { title: doc.title, description: doc.description, mimeType: doc.mimeType },
      (uri) => ({ contents: [{ uri: uri.href, mimeType: doc.mimeType, text: doc.text }] }));
  }

  // ── Prompts: the usual jobs ───────────────────────────────────────────────────────────────────────────────────────

  const platformArg = z.string().max(100).optional().describe(`Platform: ${PLATFORM_IDS.join(', ')}`);
  const skillOf = (platform?: string) => {
    const found = PLATFORMS.find((x) => x.id === platform);
    return found ? `The platform is ${found.label}: read skill/${found.skill} with read_doc before writing code.` : 'Find out the platform (inspect_project, or ask me), then read its skill with read_doc before writing code.';
  };
  const say = (...lines: (string | false | undefined)[]) => ({ messages: [{ role: 'user' as const, content: { type: 'text' as const, text: lines.filter(Boolean).join('\n') } }] });

  server.registerPrompt('implement_design', {
    title: 'Implement a design', description: 'From a design file, image or description to code that follows the screen.',
    argsSchema: z.object({ design: z.string().max(20_000).describe('Link, file or description of the design'), platform: platformArg, base_screen: z.string().max(200).optional().describe('Screen it was drawn on, such as 412x917 or iphone-16') }),
  }, ({ design, platform, base_screen }) => say(
    `Implement this design with AppDimens: ${design}`,
    'Follow skill/appdimens-design-to-code (read_doc).',
    base_screen ? `The base screen is ${base_screen}.` : 'Confirm the base screen before converting any size.',
    skillOf(platform),
    'Convert every size with convert_design_sizes, check the result with check_code and show me with calculate_sizes how the main sizes look on a small phone, a large phone and a tablet.'));

  server.registerPrompt('apply_to_existing_code', {
    title: 'Use AppDimens in existing code', description: 'Replace fixed sizes of a project with sizes that follow the screen, without changing how it looks today.',
    argsSchema: z.object({ files: z.string().max(4000).describe('Files, folders or screens to change'), platform: platformArg }),
  }, ({ files, platform }) => say(
    `Make the sizes of ${files} follow the screen with AppDimens.`,
    'Follow skill/appdimens-code-edit (read_doc). What it looks like on the base screen must not change.',
    skillOf(platform),
    'Where there are separate tablet sizes, use compare_tablet_override. Finish with check_code or check_project_files, then build and test the project.'));

  server.registerPrompt('create_screen', {
    title: 'Create a screen', description: 'A new screen with no design, from its description.',
    argsSchema: z.object({ description: z.string().max(20_000).describe('What the screen is for and what it shows'), platform: platformArg }),
  }, ({ description, platform }) => say(`Create this screen with AppDimens: ${description}`, 'Follow skill/appdimens-new-screen (read_doc).', skillOf(platform), 'Check the result with check_code.'));

  server.registerPrompt('create_custom_strategy', {
    title: 'Create a scaling strategy', description: 'A rule of your own for how sizes grow, as JSON that every AppDimens library reads.',
    argsSchema: z.object({ behavior: z.string().max(20_000).describe('How sizes should grow, such as "like the phone, but at most 1.4 times on tablets"') }),
  }, ({ behavior }) => say(
    `Write an AppDimens custom strategy with this behavior: ${behavior}`,
    'Follow skill/appdimens-custom-strategies (read_doc). First see whether a built-in or ready-made one already does it (describe_appdimens, strategies and custom_strategies).',
    'Check it with check_custom_strategies on a small phone, a large phone, a tablet and a desktop, and show me the table with the final JSON.'));

  return server;
}

// ── describe_appdimens ──────────────────────────────────────────────────────────────────────────────────────────────

interface Described { entries: Record<string, unknown>[]; note?: string }

const CATALOG_OF: Record<'strategies' | 'names' | 'screens' | 'platforms' | 'custom_strategies', () => Described> = {
  strategies: () => {
    const words = strategyTable();
    const screens = [readScreen({ width: 360, height: 800 }), readScreen({ width: 800, height: 1280 }), readScreen({ width: 1280, height: 800 })];
    return {
      entries: STRATEGIES.map((s) => ({
        strategy: s.id, layout: `16${s.prefix}sdp`, text: `16${s.prefix}ssp`, follows: s.axisFree ? 'the whole screen' : 'one side (s, w or h)', what: words.get(s.id)?.words, good_for: words.get(s.id)?.good_for,
        ...Object.fromEntries(screens.map((x) => [`16 on ${sizeOf(x)}`, Math.round(resolveSize(`16${s.prefix}sdp`, x, needStrategies()).value! * 100) / 100])),
      })),
      note: 'scaled suits apps only for phones; auto suits phone, tablet and TV in one app. Use one strategy for the layout of a screen. percent grows like scaled; a literal percentage is 50spaceW. density reads the pixel density, which is 1 in this table.',
    };
  },
  names: () => ({
    entries: [
      { part: 'number', writes: '16, 11.68, -8', means: 'The size on the 300-unit reference window.' },
      { part: 'strategy prefix', writes: STRATEGIES.map((s) => `${s.prefix || '(nothing)'} = ${s.id}`).join(', '), means: 'How it grows.' },
      { part: 'axis', writes: 's, w, h', means: 'Side it follows: the smallest, the width or the height.' },
      { part: 'kind', writes: 'dp, sp, em', means: 'Layout; text with the font size of the system; text without it.' },
      { part: 'inverter (optional)', writes: 'Ph, Lh, Pw, Lw', means: 'Change side on rotation. sdpPh: height in portrait. sdpLw: width in landscape. hdpLw: height that becomes width in landscape. wdpLh: width that becomes height in landscape.' },
      { part: 'flags (optional)', writes: 'a, i, ia', means: 'a: the aspect ratio also counts. i: does not grow in split screen.' },
      { part: 'Px (optional)', writes: 'Px', means: 'Result in physical pixels.' },
      { part: 'percentage of the window', writes: '50spaceW, 50spaceH, 50spaceSw', means: 'Literal percentage of the width, the height or the smallest side.' },
      { part: 'custom strategy', writes: '16cdp-brand, 14csp-brand', means: 'cdp for layout and csp for text, with a strategy of the project.' },
    ],
    note: 'Order: number, prefix, axis, kind, inverter, flags, Px, as in 16pwhdpLwaPx. This is how the tools here read sizes; each platform writes the same name in its own syntax (16.asdp, asdp(16), calc(16 * var(--asdp))): see platforms.',
  }),
  screens: () => ({ entries: CATALOG.map(({ id, name, platform, width, height, density }) => ({ id, name, platform, width, height, density })), note: 'Logical units. Any other size works too: pass width and height.' }),
  platforms: () => ({ entries: PLATFORMS.map((x) => ({ ...x })), note: 'Versions, imports and setup are in the skill of each one (read_doc skill/<name>) and in read_doc platforms.' }),
  custom_strategies: () => ({
    entries: [
      ...Object.values(PRESET_SPECS).map((spec) => ({ id: spec.id, type: 'ready-made', definition: spec })),
      ...Object.values(BUILT_IN_SPECS).map((spec) => ({ id: spec.id, type: 'to extend', definition: spec })),
    ],
    note: 'Use them as custom:<id>, or as "extends" in a strategies JSON. A formula is enough for simple cases: "base * pow(sw / 360, 0.8)". Read read_doc custom-strategies and schema/custom-strategy, and check with check_custom_strategies.',
  }),
};
