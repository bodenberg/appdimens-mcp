/** Which library serves each platform, and how a converted number is written there. */
import { platformOf, themeFile, unitOf, type ThemeEntry } from '../vendor/appdimens-plugin/src/core/code';
import { DEFAULT_SETTINGS, type Settings } from '../vendor/appdimens-plugin/src/core/model';
import { customId, readsAxis, round, strategyDef, toBase, toXml, type CustomStrategies } from '../vendor/appdimens-plugin/src/core/scaling';
import { parseTokens as parse } from '../vendor/appdimens-skills/tools/appdimens-kit/lib/tokens.mjs';
import type { Screen } from './screens';

export interface Platform {
  id: string;
  label: string;
  library: string;
  repository: string;
  /** As in the hub's PLATFORMS.md. */
  install: string;
  /** Skill to read before writing code for it. */
  skill: string;
  /** A size of 16 that follows the smallest side. */
  example: string;
}

const github = (repo: string) => `https://github.com/bodenberg/${repo}`;
const p = (id: string, label: string, repo: string, install: string, skill: string, example: string, library = repo): Platform =>
  ({ id, label, library, repository: github(repo), install, skill, example });

export const PLATFORMS: readonly Platform[] = [
  p('android-compose', 'Android, Jetpack Compose', 'appdimens-dynamic', 'implementation("io.github.bodenberg:appdimens-dynamic")', 'appdimens-android', '16.sdp'),
  p('android-views', 'Android, Views in Kotlin or Java', 'appdimens-dynamic', 'implementation("io.github.bodenberg:appdimens-dynamic")', 'appdimens-android', '16.sdp(context)'),
  p('android-xml', 'Android, XML layouts', 'appdimens-sdps', 'implementation("io.github.bodenberg:appdimens-sdps:3.2.0")', 'appdimens-android-xml', '@dimen/_16sdp', 'appdimens-sdps and appdimens-ssps (text)'),
  p('kmp', 'Kotlin and Compose Multiplatform', 'appdimens-kmp', 'implementation("io.github.bodenberg:appdimens-kmp")', 'appdimens-kmp', '16.sdp'),
  p('apple', 'Apple systems, SwiftUI, UIKit, AppKit', 'appdimens-ios', 'https://github.com/bodenberg/appdimens-ios', 'appdimens-apple', '16.sdp'),
  p('flutter', 'Flutter', 'appdimens-flutter', 'flutter pub add appdimens_flutter', 'appdimens-flutter', '16.sdp', 'appdimens_flutter'),
  p('react-native', 'React Native and Expo', 'appdimens-react-native', 'npm install appdimens-react-native', 'appdimens-react-native', 'sdp(16)'),
  p('web', 'Web: CSS, React, Vue, Svelte, Angular', 'appdimens-web', 'npm install webdimens', 'appdimens-web', '16sdp', 'webdimens'),
  p('dotnet', '.NET: MAUI, WPF, WinForms, WinUI', 'appdimens-net-binding', 'dotnet add package Bodenberg.AppDimens.Maui.Sdps', 'appdimens-dotnet', '16.Sdp()'),
  p('qt', 'Qt: QML and Widgets', 'appdimens-qt', 'CMake `AppDimens::Qt`', 'appdimens-qt', 'AppDimens.sdp(16)'),
  p('gtk', 'GTK, and portable C99', 'appdimens-gtk', 'pkg-config `appdimens-gtk4`', 'appdimens-gtk', '"16sdp"'),
  p('lvgl', 'LVGL, microcontrollers and embedded Linux', 'appdimens-lvgl', 'ESP-IDF · PlatformIO · Arduino · Zephyr · CMake', 'appdimens-lvgl', 'lv_ad_sdp(16)'),
  p('roku', 'Roku, BrightScript and SceneGraph', 'appdimens-roku', 'copy `source/AppDimens*.brs`', 'appdimens-roku', 'ad.sdp(16)'),
  p('python', 'Python: Tkinter, Qt, Kivy, pygame, Blender', 'appdimens-py', 'pip install git+https://github.com/bodenberg/appdimens-py', 'appdimens-python', 'ad.sdp(16)', 'appdimens'),
  p('php', 'PHP: Laravel, Symfony, WordPress', 'appdimens-php', 'from the repository (not on Packagist yet)', 'appdimens-any-platform', '$d->sdp(16)'),
  p('rust', 'Rust: egui, iced, Slint, Bevy', 'appdimens-rust', 'from the repository (not on crates.io yet)', 'appdimens-any-platform', 'd.sdp(16.0)', 'appdimens'),
  p('go', 'Go: Fyne, Gio, Ebitengine, servers', 'appdimens-go', 'go get github.com/bodenberg/appdimens-go@main', 'appdimens-any-platform', 'd.Sdp(16)'),
  p('harmonyos', 'HarmonyOS, ArkTS and ArkUI', 'appdimens-harmonyos', 'from the repository (not on ohpm yet)', 'appdimens-any-platform', 'sdp(16)', 'appdimens'),
  p('games', 'Games: Unity, Unreal, Godot, C and C++, .NET, Android', 'appdimens-games', 'Unity UPM · UE5 plugin · Godot addon', 'appdimens-games', 'AppDimens.sdp(16)'),
];

/** Games size their interface in pixels of a reference resolution, so the drawn number is already the one to write. */
export const CODE_PLATFORMS = PLATFORMS.map((x) => x.id).filter((id) => id !== 'games') as [string, ...string[]];

const quote = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
/** Words of Rust and Go that cannot name a variable, and `d`, which holds the sizes. */
const RESERVED = new Set(('d abstract as async await become box break case chan const continue crate default defer do dyn else enum extern fallthrough false final fn for func gen go goto if impl '
  + 'import in interface let loop macro map match mod move mut override package priv pub range ref return select self static struct super switch trait true try type typeof unsafe unsized use var virtual where while yield').split(' '));
/** A strategy held in a variable, named after its id. */
const variable = (id: string) => {
  const words = id.normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^A-Za-z\d]+/).filter(Boolean);
  const name = words.map((w, i) => (i ? w[0]!.toUpperCase() + w.slice(1) : w[0]!.toLowerCase() + w.slice(1))).join('');
  return RESERVED.has(name) ? `${name}Strategy` : name || 'strategy';
};

/** Libraries the design plugin has no writer for. */
const EXTRA: Record<string, (n: string, unit: string, id: string | null) => string> = {
  php: (n, unit, id) => `$d->${unit}(${n}${id === null ? '' : `, ${quote(id)}`})`,
  harmonyos: (n, unit, id) => `${unit}(${n}${id === null ? '' : `, ${quote(id)}`})`,
  go: (n, unit, id) => {
    const method = unit[0]!.toUpperCase() + unit.slice(1);
    // As in Rust, flags only exist in tokens.
    return id !== null ? `d.${method}(${n}, ${variable(id)})` : unit.endsWith('a') ? `d.Resolve(${n}, appdimens.MustToken("${unit}"))` : `d.${method}(${n})`;
  },
  rust: (n, unit, id) => {
    const f = n.includes('.') ? n : `${n}.0`;
    // Flags are not methods there, only tokens.
    return id !== null ? `d.${unit}(${f}, &${variable(id)})` : unit.endsWith('a') ? `d.resolve(${f}, token!(${unit}))` : `d.${unit}(${f})`;
  },
};
const SPACE_CODE: Record<string, (n: string, name: string) => string> = {
  'android-compose': (n, name) => `${n}.${name}`, kmp: (n, name) => `${n}.${name}`, apple: (n, name) => `${n}.${name}`, flutter: (n, name) => `${n}.${name}`,
  'react-native': (n, name) => `${name}(${n})`, web: (n, name) => `${name}(${n})`,
};

export type Kind = 'layout' | 'text';
export interface Conversion {
  strategy: string;
  axis: 's' | 'w' | 'h';
  aspect: boolean;
  kind: Kind;
  platform?: string;
  /** Rounding of the number to write. */
  step?: number;
}
export interface Converted {
  value: number;
  /** The number to write. */
  base: number;
  /** The name shared by every library, which calculate_sizes reads. */
  size: string;
  /** What it gives on the base screen: the drawn size, within the rounding. */
  on_base: number;
  /** Ready to paste, or null when this library has no direct call for it. */
  code: string | null;
}

const text = (n: number) => String(round(n, 0.0001));
const settingsOf = (c: Conversion): Settings => ({ ...DEFAULT_SETTINGS, layout: c.strategy, text: c.strategy, axis: c.axis, aspect: c.aspect });

export const WINDOW_PERCENT = 'window_percent';

/** Drawn size to the number that gives it back on the base screen. */
export function convert(value: number, c: Conversion, base: Screen, custom: CustomStrategies): Converted {
  if (c.strategy === WINDOW_PERCENT) {
    const [name, length] = { s: ['spaceSw', base.smallestWidth], w: ['spaceW', base.width], h: ['spaceH', base.height] }[c.axis] as [string, number];
    const percent = round((value / length) * 100, c.step ?? 0.01);
    return { value, base: percent, size: `${text(percent)}${name}`, on_base: round((percent / 100) * length),
      code: c.platform && SPACE_CODE[c.platform] ? SPACE_CODE[c.platform]!(text(percent), name) : null };
  }
  if (customId(c.strategy) === null && !strategyDef(c.strategy)) throw new Error(`Unknown strategy "${c.strategy}". describe_appdimens lists them; a strategy of the project is custom:<id>`);
  const kind = c.kind === 'text' ? 'sp' : 'dp';
  if (c.platform === 'android-xml') {
    if (c.strategy !== 'scaled' || c.aspect) throw new Error('Android XML resources only exist for the scaled strategy, without the aspect ratio');
    const r = toXml(value / (kind === 'sp' ? base.fontScale : 1), c.axis, base);
    const exists = r.base >= (kind === 'sp' ? 1 : -300) && r.base <= 600 && r.base !== 0;
    return { value, base: r.base, size: `${r.base}${c.axis}${kind}`, on_base: round(r.onBase * (kind === 'sp' ? base.fontScale : 1)),
      code: exists ? platformOf('android-xml').call(text(r.base), `${c.axis}${kind}`, null) : null };
  }
  const { unit, id } = unitOf(settingsOf(c), kind);
  const written = c.platform !== undefined && !(c.platform in EXTRA) ? platformOf(c.platform) : null;
  const step = Math.max(c.step ?? 0, written?.step ?? 0) || 0.01;
  const r = toBase(value, { strategy: c.strategy, axis: readsAxis(c.strategy) ? c.axis : 's', aspect: c.aspect }, base, kind, custom, step);
  const n = text(r.base);
  return {
    value, base: r.base, on_base: r.onBase,
    size: id === null ? `${n}${unit}` : `${n}${unit}-${id}`,
    code: c.platform === undefined ? null : written ? written.call(n, unit, id) : EXTRA[c.platform]!(n, unit, id),
  };
}

// ── Design tokens ───────────────────────────────────────────────────────────────────────────────────────────────────

export interface TokenFile {
  format: string;
  modes: string[];
  tokens: { name: string; value: number; kind: ThemeEntry['kind']; reason?: string }[];
  skipped: { name: string; value?: number; reason: string }[];
}
export const readTokens = parse as unknown as (content: string, options: { ext: string; mode?: string; rem: number }) => TokenFile;

/** A theme file for the platforms the design plugin writes one for. */
export function writeTheme(entries: readonly ThemeEntry[], platform: string, layout: string, textStrategy: string, strategies: string | undefined, base: Screen) {
  if (platform in EXTRA) return null;
  return themeFile(entries, { ...DEFAULT_SETTINGS, platform, layout, text: textStrategy, custom: strategies ?? '' }, base);
}
