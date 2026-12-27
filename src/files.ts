/** Where the copies in vendor/ are. dist/ and src/ are at the same depth, so this holds for both. */
import { fileURLToPath } from 'node:url';

const at = (path: string) => fileURLToPath(new URL(`../vendor/${path}`, import.meta.url));

export const HUB = at('appdimens');
export const KIT = at('appdimens-skills/tools/appdimens-kit');
export const SCHEMAS = at('appdimens-skills/schemas');
export const SKILLS = at('appdimens-skills/skills');
