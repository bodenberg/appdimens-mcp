import type { Client } from '@modelcontextprotocol/client';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { DOCS, strategyTable } from '../src/docs';
import { STRATEGIES } from '../src/engine';
import { CODE_PLATFORMS, PLATFORMS } from '../src/platforms';
import { call as callOn, connect, type Result } from './client';

let client: Client;
beforeAll(async () => { client = await connect(); });
afterAll(() => client.close());
const call = (name: string, input?: Record<string, unknown>) => callOn(client, name, input);

const PHONE = { width: 412, height: 917 };
const TABLET = { width: 800, height: 1280 };

describe('what a client sees', () => {
  test('every tool only reads and describes its answer', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(['describe_appdimens', 'calculate_sizes', 'convert_design_sizes', 'convert_design_tokens', 'compare_tablet_override',
      'convert_physical_units', 'fit_size', 'check_custom_strategies', 'check_config', 'check_code', 'search_docs', 'read_doc']);
    for (const t of tools) {
      expect(t.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false, openWorldHint: false });
      expect(t.outputSchema).toBeDefined();
    }
    // What a model reads on every conversation.
    expect(JSON.stringify(tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }))).length).toBeLessThan(24_000);
  });

  test('instructions, prompts, guides and skills', async () => {
    expect(client.getInstructions()).toContain('convert_design_sizes');
    const { prompts } = await client.listPrompts();
    expect(prompts.map((p) => p.name)).toEqual(['implement_design', 'apply_to_existing_code', 'create_screen', 'create_custom_strategy']);
    const prompt = await client.getPrompt({ name: 'implement_design', arguments: { design: 'login screen', platform: 'flutter' } });
    expect((prompt.messages[0]!.content as { text: string }).text).toContain('skill/appdimens-flutter');

    const { resources } = await client.listResources();
    expect(new Set(resources.map((r) => r.uri)).size).toBe(resources.length);
    for (const { uri } of resources) {
      const { contents } = await client.readResource({ uri });
      expect((contents[0] as { text: string }).text.length, uri).toBeGreaterThan(100);
    }
    expect(resources.filter((r) => r.uri.startsWith('skill://'))).toHaveLength(DOCS.filter((d) => /^skill\/[^/]+$/.test(d.id)).length);
  });
});

describe('describe_appdimens', () => {
  test('every strategy is explained', () => {
    const words = strategyTable();
    for (const s of STRATEGIES) expect(words.get(s.id)?.words, s.id).toBeTruthy();
  });

  test('each topic answers, and the filter narrows it', async () => {
    for (const topic of ['strategies', 'names', 'screens', 'platforms', 'custom_strategies']) {
      const { data, text } = await call('describe_appdimens', { topic });
      expect(data.entries.length).toBeGreaterThan(5);
      expect(text).toContain('| --- |');
    }
    expect((await call('describe_appdimens', { topic: 'screens', filter: 'iPad' })).data.entries.every((e: Result) => /ipad/i.test(e.id))).toBe(true);
    expect((await call('describe_appdimens', { topic: 'platforms', filter: 'nothing like it' })).data.entries).toEqual([]);
  });

  test('libraries and install lines are the ones of the family guide', () => {
    const guide = DOCS.find((d) => d.id === 'platforms')!.text;
    for (const p of PLATFORMS) {
      expect(guide, p.id).toContain(p.repository);
      expect(DOCS.some((d) => d.id === `skill/${p.skill}`), p.skill).toBe(true);
      if (!/^from the repository/.test(p.install)) expect(guide, p.id).toContain(p.install);
    }
  });
});

describe('calculate_sizes', () => {
  test('the numbers of the guide', async () => {
    const { data } = await call('calculate_sizes', { sizes: ['16sdp', '16asdp'], screens: [300, 360, 720, 1080].map((width) => ({ width, height: width * 2 })) });
    expect(data.results.map((r: Result) => r.sizes.map((s: Result) => Math.round(s.value * 10) / 10))).toEqual([[16, 16], [19.2, 19.2], [38.4, 29.4], [57.6, 32.6]]);
  });

  test('text, pixels, percentages, split screen and custom strategies', async () => {
    const { data, text } = await call('calculate_sizes', {
      sizes: ['10ssp', '10sem', '10sdpPx', '50spaceW', '10sdpi', '10cdp-half', '10cdp', '-10sdp', '1.5e1sdp'],
      screens: [{ width: 600, height: 900, density: 2, font_scale: 1.5, multi_window: true }],
      custom_strategies: JSON.stringify({ version: 1, default: 'half', strategies: [{ id: 'half', multiplier: 0.5, rules: [{ name: 'wide', when: { width: { min: 500 } }, set: { multiplier: 0.25 } }] }] }),
    });
    expect(data.results[0].sizes.map((s: Result) => [s.value, s.unit])).toEqual(
      [[30, 'dp'], [20, 'dp'], [40, 'px'], [300, 'dp'], [10, 'dp'], [5, 'dp'], [5, 'dp'], [-20, 'dp'], [30, 'dp']]);
    expect(data.results[0].sizes[5].rules).toEqual(['wide']);
    expect(text).toContain('wide');
  });

  test('mistakes say what to do', async () => {
    const on = { screens: [PHONE] };
    await expect(call('calculate_sizes', { sizes: ['16dp'], ...on })).rejects.toThrow(/not an AppDimens size.*16sdp/);
    await expect(call('calculate_sizes', { sizes: ['16cdp'], ...on })).rejects.toThrow(/which strategy/);
    await expect(call('calculate_sizes', { sizes: ['16cdp-nope'], ...on })).rejects.toThrow(/nope/);
    await expect(call('calculate_sizes', { sizes: ['16sdp'], screens: [{ id: 'nokia' }] })).rejects.toThrow(/Unknown screen "nokia"/);
    await expect(call('calculate_sizes', { sizes: ['16sdp'], screens: [{ width: 300 }] })).rejects.toThrow(/width and a height/);
    await expect(call('calculate_sizes', { sizes: ['16sdp'], screens: [{ ...PHONE, dpi: 3 }] })).rejects.toThrow(/dpi/);
    await expect(call('calculate_sizes', { sizes: ['16cdp'], ...on, formula: 'base * nope' })).rejects.toThrow(/formula: .*nope/);
  });
});

describe('convert_design_sizes', () => {
  test('gives back the drawn size on the base screen, whatever the strategy, platform, side and kind', async () => {
    const values = [8, 14, 16, 24.5, 320];
    const strategies = [...STRATEGIES.map((s) => s.id), 'custom:compactFirst'];
    for (const base_screen of [{ ...PHONE, font_scale: 1.2 }, TABLET, { width: 1440, height: 900 }]) {
      for (const strategy of strategies) {
        for (const extra of [{ axis: 's', kind: 'layout' }, { axis: 'w', kind: 'text' }, { axis: 'h', kind: 'layout', aspect_ratio: true }]) {
          const { data } = await call('convert_design_sizes', { values, base_screen, strategy, ...extra });
          // The written number, read again by the other tool, is what the design shows.
          const again = await call('calculate_sizes', { sizes: data.sizes.map((s: Result) => s.size), screens: [base_screen] });
          data.sizes.forEach((s: Result, i: number) => {
            const label = `${strategy} ${JSON.stringify(extra)} ${values[i]}`;
            expect(Math.abs(s.on_base - values[i]!), label).toBeLessThan(0.05);
            expect(Math.abs(again.data.results[0].sizes[i].value - s.on_base), label).toBeLessThan(0.006);
          });
        }
      }
    }
  });

  test('writes the code of each platform', async () => {
    const code: Record<string, string | null> = {};
    for (const platform of CODE_PLATFORMS) code[platform] = (await call('convert_design_sizes', { values: [16], base_screen: PHONE, platform })).data.sizes[0].code;
    expect(code).toEqual({
      'android-compose': '11.65.asdp', 'android-views': '11.65.asdp(context)', 'android-xml': '@dimen/_12sdp', kmp: '11.65.asdp', apple: '11.65.asdp', flutter: '11.65.asdp',
      'react-native': 'asdp(11.65)', web: 'calc(11.65 * var(--asdp))', dotnet: '11.65.ASdp()', qt: 'AppDimens.asdp(11.65)', gtk: '"11.65asdp"', lvgl: 'lv_ad_asdp(12)',
      roku: 'ad.asdp(11.65)', python: 'ad.asdp(11.65)', php: '$d->asdp(11.65)', rust: 'd.asdp(11.65)', go: 'd.Asdp(11.65)', harmonyos: 'asdp(11.65)',
    });
  });

  test('Android XML moves in the steps of its folders', async () => {
    const { data } = await call('convert_design_sizes', { values: [16], base_screen: PHONE, platform: 'android-xml', check_on: [{ width: 360, height: 800 }] });
    expect(data).toMatchObject({ strategy: 'scaled', sizes: [{ write: 12, size: '12sdp', on_screens: [14.4] }] });
    await expect(call('convert_design_sizes', { values: [16], base_screen: PHONE, platform: 'android-xml', strategy: 'auto' })).rejects.toThrow(/scaled/);
  });

  test('percentages, exported images and a strategy of its own', async () => {
    expect((await call('convert_design_sizes', { values: [206], base_screen: PHONE, strategy: 'window_percent', axis: 'w', platform: 'web' })).data.sizes[0]).toMatchObject({ write: 50, size: '50spaceW', code: 'spaceW(50)' });
    expect((await call('convert_design_sizes', { values: [48], base_screen: PHONE, pixels_per_unit: 3 })).data.sizes[0].write).toBe(11.65);
    expect((await call('convert_design_sizes', { values: [16], base_screen: PHONE, formula: 'base * 2', platform: 'rust' })).data).toMatchObject({ strategy: 'custom:formula', sizes: [{ write: 8, code: 'd.cdp(8.0, &formula)' }] });
    expect((await call('convert_design_sizes', { values: [16], base_screen: PHONE, formula: 'base * 2', platform: 'go' })).data.sizes[0].code).toBe('d.Cdp(8, formula)');
    expect((await call('convert_design_sizes', { values: [16], base_screen: PHONE, custom_strategies: '{"version":1,"strategies":[{"id":"default","multiplier":2}]}', strategy: 'custom:default', platform: 'go' })).data.sizes[0].code).toBe('d.Cdp(5.83, defaultStrategy)');
    expect((await call('convert_design_sizes', { values: [16], base_screen: PHONE, strategy: 'scaled', aspect_ratio: true, platform: 'go' })).data.sizes[0].code).toMatch(/^d\.Resolve\([\d.]+, appdimens\.MustToken\("sdpa"\)\)$/);
  });

  test('refuses what would be wrong', async () => {
    await expect(call('convert_design_sizes', { values: [16], base_screen: { width: 1080, height: 2400 } })).rejects.toThrow(/physical pixels.*density/s);
    expect((await call('convert_design_sizes', { values: [16], base_screen: { width: 1080, height: 2400 }, logical_units: true })).data.sizes).toHaveLength(1);
    await expect(call('convert_design_sizes', { values: [16], base_screen: PHONE, platform: 'games' })).rejects.toThrow(/reference resolution/);
    await expect(call('convert_design_sizes', { values: [16], base_screen: PHONE, strategy: 'custom:compact' })).rejects.toThrow(/compact/);
    await expect(call('convert_design_sizes', { values: [16], base_screen: PHONE, strategy: 'linear' })).rejects.toThrow(/Unknown strategy "linear"/);
    await expect(call('convert_design_sizes', { values: [16] })).rejects.toThrow(/base_screen/);
  });
});

describe('convert_design_tokens', () => {
  const content = JSON.stringify({
    spacing: { md: { $type: 'dimension', $value: '16px' } }, radius: { card: { $type: 'dimension', $value: '12px' } }, font: { size: { body: { $type: 'dimension', $value: '14px' } } },
    border: { hairline: { $type: 'dimension', $value: '1px' } }, color: { primary: { $type: 'color', $value: '#123456' } },
  });

  test('a theme for each platform', async () => {
    for (const platform of CODE_PLATFORMS) {
      const { data, text } = await call('convert_design_tokens', { content, platform, base_screen: PHONE });
      expect(data.tokens, platform).toHaveLength(4);
      expect(data.problems, platform).toEqual([]);
      if (['php', 'rust', 'go', 'harmonyos'].includes(platform)) expect(data.theme).toBeNull();
      else expect(data.theme.text, platform).toMatch(/hairline/i);
      expect(text).toMatch(/hairline/i);
    }
  });

  test('CSS variables, rem and mistakes', async () => {
    const { data } = await call('convert_design_tokens', { content: ':root { --space-md: 1rem; --color: #fff; }', format: 'css', platform: 'web', base_screen: PHONE, pixels_per_rem: 10 });
    expect(data.tokens).toMatchObject([{ name: 'space-md', drawn: 10 }]);
    await expect(call('convert_design_tokens', { content: '{', platform: 'web', base_screen: PHONE })).rejects.toThrow(/JSON/);
    expect((await call('convert_design_tokens', { content: '{}', platform: 'web', base_screen: PHONE })).data.problems).toHaveLength(1);
  });
});

test('compare_tablet_override tells a leftover from a decision', async () => {
  const { data } = await call('compare_tablet_override', { sizes: [{ phone: 16, tablet: 24 }, { name: 'title', phone: 20, tablet: 40 }, { phone: 0, tablet: 0 }], phone_screen: { width: 360, height: 800 }, tablet_screen: { width: 600, height: 960 } });
  expect(data.sizes.map((s: Result) => s.verdict)).toEqual(['delete_override', 'keep_override', 'delete_override']);
  expect(data.sizes[1].name).toBe('title');
});

test('a name with bars and backslashes stays in its table cell', async () => {
  const { text } = await call('compare_tablet_override', { sizes: [{ name: 'a\\|b', phone: 16, tablet: 24 }], phone_screen: { width: 360, height: 800 }, tablet_screen: { width: 600, height: 960 } });
  expect(text).toContain(String.raw`| a\\\|b |`);
});

test('convert_physical_units and fit_size', async () => {
  const { data } = await call('convert_physical_units', { values: [25.4], unit: 'mm', ppi: 320 });
  expect(data.lengths[0].inch).toBeCloseTo(1, 5);
  expect(data.lengths[0].px).toBeCloseTo(320, 3);
  expect(data.lengths[0].dp).toBeCloseTo(160, 3);
  expect((await call('fit_size', { min: 12, max: 20, limit: 17.3 })).data).toMatchObject({ value: 17, fits: true });
  expect((await call('fit_size', { min: 12, max: 20, limit: 11 })).data).toMatchObject({ value: 0, fits: false });
  expect((await call('fit_size', { min: 0, max: 10, step: 0.001, limit: 9 })).text).toContain('4096');
});

test('check_custom_strategies says where the mistakes are and shows the good ones', async () => {
  const bad = await call('check_custom_strategies', { custom_strategies: '{"version":1,"strategies":[{"id":"a","multiplier":"x"}]}', formula: 'base * (' });
  expect(bad.data).toMatchObject({ valid: false, problems: [{ path: '/strategies/0/multiplier' }, { path: 'formula' }] });
  const good = await call('check_custom_strategies', { formula: 'base * 2', screens: [PHONE], base: 10 });
  expect(good.data).toMatchObject({ valid: true, default_strategy: 'formula', results: [{ value: 20 }] });
  await expect(call('check_custom_strategies')).rejects.toThrow(/custom_strategies, formula or both/);
});

test('check_config', async () => {
  expect((await call('check_config', { kind: 'project_config', content: '{"targets":[{"platform":"web","library":"webdimens"}]}' })).data).toEqual({ valid: true, problems: [] });
  expect((await call('check_config', { kind: 'project_config', content: '{"targets":[{"platform":"web","library":"appdimens-ios"}]}' })).data.problems[0].path).toBe('/targets/0/library');
  expect((await call('check_config', { kind: 'layout_intent', content: '{}' })).data.valid).toBe(false);
  await expect(call('check_config', { kind: 'layout_intent', content: 'nope' })).rejects.toThrow(/Not valid JSON/);
});

describe('check_code', () => {
  test('finds raw sizes and suggests the tool, not the command line', async () => {
    for (const [file_name, code] of [['Home.kt', 'Modifier.padding(16.dp)'], ['home.css', 'a { padding: 16px }'], ['Home.tsx', 'const s = { padding: 16, fontSize: 14 }'],
      ['Home.swift', '.padding(16)'], ['home.dart', 'EdgeInsets.all(16)'], ['res/layout/home.xml', '<View android:padding="16dp" android:textSize="14sp"/>']] as const) {
      const { data, text } = await call('check_code', { file_name, code, react_native: file_name === 'Home.tsx' });
      expect(data.warnings + data.errors, file_name).toBeGreaterThan(0);
      expect(text, file_name).toContain('convert_design_sizes');
      expect(text, file_name).not.toMatch(/cli\.mjs|node "/);
    }
  });

  test('uses the decisions of the project', async () => {
    const config = JSON.stringify({ targets: [{ platform: 'android-compose', library: 'appdimens-dynamic' }], design: { baseScreen: PHONE }, customStrategies: { file: '/etc/passwd' } });
    expect((await call('check_code', { file_name: 'Home.kt', code: 'Modifier.padding(16.dp)', config })).data.findings[0].message).toContain('on the base screen 412×917');
    await expect(call('check_code', { file_name: 'Home.kt', code: '', config: '{}' })).rejects.toThrow(/targets/);
  });

  test('the name of a file never reaches a real one, and long answers are cut', async () => {
    expect((await call('check_code', { file_name: '../../../etc/passwd', code: 'x' })).data.language).toBeNull();
    const many = await call('check_code', { file_name: 'a.kt', code: '16.dp\n'.repeat(1000) });
    expect(many.data).toMatchObject({ warnings: 1000, left_out: 700 });
    const minified = await call('check_code', { file_name: 'a.css', code: 'padding: 16px '.repeat(20_000) });
    expect(minified.text).toContain('1 line too long');
  });
});

describe('guides', () => {
  test('search finds the page that answers', async () => {
    for (const [query, id] of [['install flutter', 'skill/appdimens-flutter'], ['split screen rotation foldable', 'orientation'], ['upgrade old names', 'migration']] as const) {
      expect((await call('search_docs', { query })).data.results.slice(0, 3).map((r: Result) => r.id), query).toContain(id);
    }
    expect((await call('search_docs', { query: 'zzzz' })).data.results).toEqual([]);
  });

  test('every document can be read, whole or by section', async () => {
    const { data } = await call('read_doc');
    expect(data.documents).toHaveLength(DOCS.length);
    for (const { id } of data.documents) {
      const doc = (await call('read_doc', { id })).data;
      expect(doc.text.length, id).toBeGreaterThan(50);
      if (doc.sections) for (const section of doc.sections) expect((await call('read_doc', { id, section })).data.text, `${id} ${section}`).toBeTruthy();
      if (/^skill\//.test(id) && doc.text.includes('cli.mjs')) expect(doc.note).toContain('convert_design_sizes');
    }
    await expect(call('read_doc', { id: '../package.json' })).rejects.toThrow(/No document/);
    await expect(call('read_doc', { id: 'guide', section: 'nope' })).rejects.toThrow(/Sections:/);
  });
});

test('hostile input is an answer, not a crash', async () => {
  const deep = '('.repeat(4900);
  await expect(call('calculate_sizes', { sizes: ['1cdp'], screens: [PHONE], formula: `${deep}1${')'.repeat(4900)}` })).rejects.toThrow(/^.{0,100}\n.*nested.{0,500}$/);
  await expect(call('convert_design_tokens', { content: `${'{"a":'.repeat(50_000)}1${'}'.repeat(50_000)}`, platform: 'web', base_screen: PHONE })).rejects.toThrow(/too deeply/);
  await expect(call('check_code', { file_name: 'a.kt', code: ' '.repeat(400_001) })).rejects.toThrow(/400000/);
  await expect(call('nope')).rejects.toThrow();
  expect((await call('describe_appdimens', { topic: 'names' })).data.entries).toBeTruthy();
});
