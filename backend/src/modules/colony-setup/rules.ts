import { flatKey } from '@/modules/colony/flat.js';

/** Creating a colony from the Padosi team console (CON-03) and its invite link (CON-04). */

export const MAX_UNITS = 5000;
export const PAGE = 50;
/** Same target as the verification queue (24 hours from the request). */
export const SLA_HOURS = 24;

type LocalText = { en: string; hi?: string };

/** Hindi for the usual block words, so "Block A" reads "ब्लॉक A" in the app. Other names stay as they are. */
const BLOCK_WORDS: Record<string, string> = {
  block: 'ब्लॉक',
  tower: 'टावर',
  wing: 'विंग',
  pocket: 'पॉकेट',
  phase: 'फेज़',
  sector: 'सेक्टर',
  lane: 'गली',
  gali: 'गली',
  street: 'गली',
};

export function blockName(raw: string): LocalText {
  const en = raw.trim().replace(/\s+/g, ' ');
  const m = /^(\p{L}+)\s+(.+)$/u.exec(en);
  const word = m ? BLOCK_WORDS[m[1]!.toLowerCase()] : undefined;
  return word ? { en, hi: `${word} ${m![2]}` } : { en };
}

/**
 * The label stored for a flat. Labels are unique in the whole colony, so flat 101 in Block A and in
 * Block C are stored as A-101 and C-101. Joining still works with "101": `flatKey` drops the prefix.
 */
export function unitLabel(label: string, block: string | null): string {
  const clean = label.trim().replace(/\s+/g, ' ');
  if (!block) return clean;
  const hasPrefix = flatKey(clean, block) !== flatKey(clean);
  if (hasPrefix) return clean;
  const prefix = block.trim().split(/\s+/).pop()!;
  return `${prefix}-${clean}`;
}

/** Same flat as far as residents are concerned (case, spaces and the block prefix do not matter). */
export function unitKey(label: string, block: string | null): string {
  return `${(block ?? '').trim().toLowerCase()}|${flatKey(label, block ?? undefined)}`;
}

export const inviteUrl = (base: string, code: string) => `${base}/${code}`;
export const claimUrl = (rwaWeb: string) => `${rwaWeb}/login`;
export const posterPath = (id: string) => `/v1/admin/neighbourhoods/${id}/poster`;

/** A file name made of the colony's English name: "padosi-poster-sushant-lok-phase-2.pdf". */
export function posterFileName(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);
  return `padosi-poster-${slug || 'colony'}.pdf`;
}
