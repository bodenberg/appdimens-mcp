/** The guides, skills and schemas of the AppDimens family: a list, a search and a reader. */
import { readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { HUB, SCHEMAS, SKILLS } from './files';

export interface Doc {
  id: string;
  title: string;
  description: string;
  kind: 'guide' | 'skill' | 'schema';
  mimeType: string;
  text: string;
}
interface Section { doc: Doc; heading: string; level: number; text: string }

const GUIDES: [id: string, file: string, title: string, description: string][] = [
  ['guide', 'DOCS/GUIDE.md', 'Beginner guide', 'What AppDimens is, what to install and which strategy to choose.'],
  ['examples', 'DOCS/EXAMPLES.md', 'Examples', 'Working code for each platform.'],
  ['platforms', 'DOCS/PLATFORMS.md', 'Platforms', 'Libraries, versions, install lines and how each feature is written on each platform.'],
  ['custom-strategies', 'DOCS/CUSTOM.md', 'Custom strategies', 'Write a scaling rule of your own in code, as a formula or as JSON.'],
  ['orientation', 'DOCS/ORIENTATION.md', 'Orientation', 'Rotation, split screen and foldables.'],
  ['migration', 'DOCS/MIGRATION.md', 'Migration', 'Upgrade from older versions and older names.'],
  ['theory', 'DOCS/THEORY.md', 'Theory', 'The mathematics behind each strategy.'],
  ['specification', 'conformance/SPEC.md', 'Specification', 'What every library must compute, in plain formulas.'],
];

/** The skills were written for agents that have the kit on disk. Here its commands are tools. */
export const KIT_TOOLS = 'Where a skill runs `cli.mjs`, call the tool of this server instead: normalize = convert_design_sizes, tokens = convert_design_tokens, ' +
  'compare = compare_tablet_override, vectors = calculate_sizes, devices = describe_appdimens, custom = check_custom_strategies, validate = check_config, ' +
  'lint = check_code (or check_project_files), detect = inspect_project.';

const front = (text: string, key: string) => new RegExp(`^${key}:\\s*(.+)$`, 'm').exec(/^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? '')?.[1]?.trim() ?? '';
const read = (path: string) => readFileSync(path, 'utf8');

function load(): Doc[] {
  const docs: Doc[] = GUIDES.map(([id, file, title, description]) => ({ id, title, description, kind: 'guide', mimeType: 'text/markdown', text: read(join(HUB, file)) }));
  for (const name of readdirSync(SKILLS).sort()) {
    const text = read(join(SKILLS, name, 'SKILL.md'));
    docs.push({ id: `skill/${name}`, title: name, description: front(text, 'description'), kind: 'skill', mimeType: 'text/markdown', text });
    let extra: string[] = [];
    try {
      extra = readdirSync(join(SKILLS, name, 'references')).sort();
    } catch { /* most skills are one file */ }
    for (const file of extra) {
      const body = read(join(SKILLS, name, 'references', file));
      const title = /^#\s+(.+)$/m.exec(body)?.[1] ?? file;
      docs.push({ id: `skill/${name}/references/${file}`, title, description: `Reference of the ${name} skill.`, kind: 'skill', mimeType: 'text/markdown', text: body });
    }
  }
  for (const file of readdirSync(SCHEMAS).sort()) {
    const text = read(join(SCHEMAS, file));
    const { title, description } = JSON.parse(text) as { title: string; description: string };
    docs.push({ id: `schema/${basename(file, '.schema.json')}`, title, description, kind: 'schema', mimeType: 'application/schema+json', text });
  }
  return docs;
}

export const DOCS: readonly Doc[] = load();
export const uriOf = (doc: Doc) => `appdimens://docs/${doc.id}`;

/** The table of the beginner guide: strategy, what it does and what it is good for. */
export function strategyTable(): Map<string, { words: string; good_for: string }> {
  const guide = DOCS.find((d) => d.id === 'guide')!.text;
  const plain = (s: string) => s.replace(/[`*]/g, '').trim();
  return new Map([...guide.matchAll(/^\| \*\*(\w+)\*\*[^|]*\|[^|]*\|([^|]*)\|([^|]*)\|$/gm)].map((m) => [m[1]!, { words: plain(m[2]!), good_for: plain(m[3]!) }]));
}

function sectionsOf(doc: Doc): Section[] {
  if (doc.kind === 'schema') return [{ doc, heading: doc.title, level: 1, text: doc.text }];
  const out: Section[] = [{ doc, heading: doc.title, level: 0, text: '' }];
  let fence = false;
  for (const line of doc.text.replace(/^---\n[\s\S]*?\n---\n/, '').split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const h = fence ? null : /^(#{1,4})\s+(.+?)\s*$/.exec(line);
    if (h) out.push({ doc, heading: h[2]!, level: h[1]!.length, text: '' });
    out[out.length - 1]!.text += `${line}\n`;
  }
  return out.filter((s) => s.text.trim());
}
const SECTIONS = DOCS.flatMap(sectionsOf);

// Search: BM25 over sections, with the heading and the title counted more than once.
const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const words = (s: string) => fold(s).match(/[a-z\d]+/g) ?? [];
const index = SECTIONS.map((s) => {
  const counts = new Map<string, number>();
  let length = 0;
  for (const [text, weight] of [[s.text, 1], [s.heading, 4], [s.doc.title, 2]] as const) {
    for (const w of words(text)) counts.set(w, (counts.get(w) ?? 0) + weight), length += weight;
  }
  return { counts, length };
});
const average = index.reduce((n, d) => n + d.length, 0) / index.length;

export interface Hit { id: string; title: string; section: string; excerpt: string }

export function searchDocs(query: string, limit: number): Hit[] {
  const terms = [...new Set(words(query))];
  const idf = terms.map((t) => {
    const n = index.filter((d) => d.counts.has(t)).length;
    return Math.log(1 + (index.length - n + 0.5) / (n + 0.5));
  });
  return SECTIONS.map((s, i) => {
    const d = index[i]!;
    const score = terms.reduce((sum, t, k) => {
      const f = d.counts.get(t) ?? 0;
      return sum + (idf[k]! * f * 2.2) / (f + 1.2 * (0.25 + (0.75 * d.length) / average));
    }, 0);
    return { s, score };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score).slice(0, limit)
    .map(({ s }) => ({ id: s.doc.id, title: s.doc.title, section: s.heading, excerpt: excerpt(s.text, terms) }));
}

function excerpt(text: string, terms: string[]): string {
  const lines = text.split('\n').map((l) => l.trim()).filter((l) => l && !/^(#|```|\|?\s*:?-{3})/.test(l));
  const best = lines.map((l, i) => ({ i, n: terms.filter((t) => fold(l).includes(t)).length })).sort((a, b) => b.n - a.n || a.i - b.i)[0];
  const out = lines.slice(best?.i ?? 0, (best?.i ?? 0) + 3).join(' ');
  return out.length > 320 ? `${out.slice(0, 319)}…` : out;
}

/** Longer documents are read by section: a whole one could fill the context of the agent. */
export const LONG = 24_000;

export function readDoc(id: string, section?: string): { doc: Doc; text: string; outline?: string[] } {
  const doc = DOCS.find((d) => d.id === id);
  if (!doc) throw new Error(`No document "${id}". search_docs finds them; the ids are: ${DOCS.map((d) => d.id).join(', ')}`);
  const all = SECTIONS.filter((s) => s.doc === doc);
  if (section !== undefined) {
    const wanted = fold(section).replace(/^#+\s*/, '').trim();
    const at = [(h: string) => h === wanted, (h: string) => h.includes(wanted)].map((test) => all.findIndex((s) => test(fold(s.heading)))).find((i) => i >= 0);
    if (at === undefined || !wanted) throw new Error(`"${id}" has no section "${section}". Sections: ${all.map((s) => s.heading).join(' | ')}`);
    let end = at + 1;
    while (end < all.length && all[end]!.level > all[at]!.level) end++;
    return { doc, text: all.slice(at, end).map((s) => s.text).join('') };
  }
  if (doc.kind !== 'schema' && doc.text.length > LONG) {
    return { doc, text: all[0]!.text, outline: all.map((s) => `${'  '.repeat(Math.max(0, s.level - 1))}${s.heading}`) };
  }
  return { doc, text: doc.text };
}
