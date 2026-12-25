import type { UnitRow } from '../../api/types'

/**
 * Blocks & flats sheet for New colony (Figma CON-03, FEW-00-05): reads the CSV in the browser, finds the
 * block / flat / type columns and does a dry run before anything is sent. Duplicates are skipped here,
 * the same way the backend matches flats (backend/src/modules/colony/flat.ts).
 */

export type Columns = { block: number | null; label: number; type: number | null }
export type Sheet = { rows: string[][]; header: string[] | null; columns: Columns }
export type DryRun = {
  units: UnitRow[]
  blocks: number
  duplicates: string[]
  /** Rows with a flat but no block, in a sheet where other rows have blocks. */
  noBlock: number
  /** Flat longer than 20 or block longer than 40 characters. */
  tooLong: number
}

const TYPES = new Set(['flat', 'house', 'shop', 'plot'])
const BLOCK_WORDS = [
  'block',
  'tower',
  'wing',
  'building',
  'pocket',
  'phase',
  'blockname',
  'towername',
  'lane',
]
const FLAT_WORDS = ['flat', 'flatno', 'flatnumber', 'unit', 'unitno', 'unitnumber', 'house', 'houseno']
const FLAT_WORDS_2 = ['housenumber', 'number', 'no', 'label', 'door', 'doorno', 'apartment', 'apt']
const TYPE_WORDS = ['type', 'unittype', 'kind', 'category']

/** Splits CSV text into rows of cells. Handles quotes, and comma, semicolon or tab separators. */
export function parseCsv(text: string): string[][] {
  const clean = text.replace(/^﻿/, '')
  const first = clean.split(/\r?\n/, 1)[0] ?? ''
  const sep = [',', ';', '\t'].reduce((best, s) => (count(first, s) > count(first, best) ? s : best), ',')
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i]!
    if (quoted) {
      if (ch === '"' && clean[i + 1] === '"') {
        cell += '"'
        i++
      } else if (ch === '"') quoted = false
      else cell += ch
    } else if (ch === '"') quoted = true
    else if (ch === sep) {
      row.push(cell.trim())
      cell = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && clean[i + 1] === '\n') i++
      row.push(cell.trim())
      rows.push(row)
      row = []
      cell = ''
    } else cell += ch
  }
  if (cell || row.length) {
    row.push(cell.trim())
    rows.push(row)
  }
  return rows.filter((r) => r.some((c) => c !== ''))
}

const count = (s: string, ch: string) => s.split(ch).length - 1
const word = (s: string) => s.toLowerCase().replace(/[^a-z]/g, '')

/** Finds the columns from the header row; without one, guesses from the shape of the data. */
export function readSheet(text: string): Sheet {
  const all = parseCsv(text)
  const head = (all[0] ?? []).map(word)
  const find = (words: string[]) => {
    const i = head.findIndex((h) => words.includes(h))
    return i === -1 ? null : i
  }
  const label = find(FLAT_WORDS) ?? find(FLAT_WORDS_2)
  if (label !== null) {
    return {
      rows: all.slice(1),
      header: all[0]!,
      columns: { block: find(BLOCK_WORDS), label, type: find(TYPE_WORDS) },
    }
  }
  const width = Math.max(0, ...all.map((r) => r.length))
  const typeCol = width >= 3 && all.every((r) => !r[2] || TYPES.has(r[2].toLowerCase())) ? 2 : null
  return {
    rows: all,
    header: null,
    columns: width >= 2 ? { block: 0, label: 1, type: typeCol } : { block: null, label: 0, type: null },
  }
}

/** What would be imported: duplicates and bad rows are left out and counted. */
export function dryRun(sheet: Sheet): DryRun {
  const { block: b, label: l, type: ty } = sheet.columns
  const withBlocks = b !== null && sheet.rows.some((r) => (r[b] ?? '').trim() !== '')
  const seen = new Set<string>()
  const blocks = new Set<string>()
  const out: DryRun = { units: [], blocks: 0, duplicates: [], noBlock: 0, tooLong: 0 }
  for (const r of sheet.rows) {
    const label = (r[l] ?? '').trim().replace(/\s+/g, ' ')
    if (!label) continue
    const block = b !== null ? (r[b] ?? '').trim().replace(/\s+/g, ' ') || null : null
    if (withBlocks && !block) {
      out.noBlock++
      continue
    }
    if (label.length > 20 || (block?.length ?? 0) > 40) {
      out.tooLong++
      continue
    }
    const key = `${(block ?? '').toLowerCase()}|${flatKey(label, block ?? undefined)}`
    if (seen.has(key)) {
      out.duplicates.push(unitLabel(label, block))
      continue
    }
    seen.add(key)
    if (block) blocks.add(block.toLowerCase())
    const type = ty !== null ? (r[ty] ?? '').trim().toLowerCase() : ''
    out.units.push({
      ...(block ? { block } : {}),
      label,
      type: TYPES.has(type) ? (type as UnitRow['type']) : 'flat',
    })
  }
  out.blocks = blocks.size
  return out
}

/** Keeps a separator only between two digits: 12/3 and 123 are different houses. */
const compact = (s: string) =>
  s
    .toUpperCase()
    .replace(/(?<=\p{N})[^\p{L}\p{N}]+(?=\p{N})/gu, '~')
    .replace(/[^\p{L}\p{N}~]/gu, '')
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Same as the backend: "204", "C-204", "c 204" and "C204" in Block C are one flat. */
function flatKey(flat: string, block?: string): string {
  const prefix = compact(block?.trim().split(/\s+/).pop() ?? '')
  let rest = flat.trim().toUpperCase()
  if (prefix) {
    const withSeparator = new RegExp(`^${escape(prefix)}[\\s\\-/.]+(?=[\\p{L}\\p{N}])`, 'u')
    const joined = new RegExp(`^${escape(prefix)}(?=\\d)`, 'u')
    if (withSeparator.test(rest)) rest = rest.replace(withSeparator, '')
    else if (/\p{L}$/u.test(prefix)) rest = rest.replace(joined, '')
  }
  return compact(rest)
}

/** How the flat is saved: 101 in Block B becomes B-101. */
function unitLabel(label: string, block: string | null) {
  if (!block) return label
  if (flatKey(label, block) !== flatKey(label)) return label
  return `${block.split(/\s+/).pop()}-${label}`
}
