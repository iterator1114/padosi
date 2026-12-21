/** Keeps a separator only between two digits: 12/3 and 123 are different houses. */
const compact = (s: string) =>
  s
    .toUpperCase()
    .replace(/(?<=\p{N})[^\p{L}\p{N}]+(?=\p{N})/gu, '~')
    .replace(/[^\p{L}\p{N}~]/gu, '');
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * People write the same flat as "204", "C-204", "c 204" or "C204". Returns one form for all of them.
 * `block` is the block's name ("Block C", "Tower 1"); its last word is the prefix that gets removed.
 * A numeric prefix is removed only before a separator, so flat 104 in Tower 1 stays 104.
 */
export function flatKey(flat: string, block?: string): string {
  const prefix = compact(block?.trim().split(/\s+/).pop() ?? '');
  let rest = flat.trim().toUpperCase();
  if (prefix) {
    const withSeparator = new RegExp(`^${escape(prefix)}[\\s\\-/.]+(?=[\\p{L}\\p{N}])`, 'u');
    const joined = new RegExp(`^${escape(prefix)}(?=\\d)`, 'u');
    if (withSeparator.test(rest)) rest = rest.replace(withSeparator, '');
    else if (/\p{L}$/u.test(prefix)) rest = rest.replace(joined, '');
  }
  return compact(rest);
}
