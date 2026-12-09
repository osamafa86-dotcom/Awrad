// Username + password account helpers. No imports: this file runs unchanged in Node, React Native/web
// and Deno. `supabase/functions/_shared/account.ts` is a byte-identical copy (drift-tested).

export const INTERNAL_EMAIL_DOMAIN = 'users.awrad.local';
export const USERNAME_PATTERN = /^[a-z0-9][a-z0-9._-]{2,29}$/;
/** Lowercase letters and digits without the look-alikes i, l, o, 0, 1. 31 symbols. */
export const PASSWORD_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
export const MIN_PASSWORD_LENGTH = { student: 8, staff: 10 } as const;

export type AccountKind = 'student' | 'staff';

const FALLBACK_USERNAME = 'student';
const SUGGESTION_MAX = 20;

const LETTERS: Record<string, string> = {};
const addLetters = (chars: string, latin: string): void => {
  for (const c of chars) LETTERS[c] = latin;
};
addLetters('اأإآع', 'a');
addLetters('ب', 'b');
addLetters('تط', 't');
addLetters('ثذ', 'th');
addLetters('ج', 'j');
addLetters('حه', 'h');
addLetters('خ', 'kh');
addLetters('دض', 'd');
addLetters('ر', 'r');
addLetters('زظ', 'z');
addLetters('سص', 's');
addLetters('ش', 'sh');
addLetters('غ', 'gh');
addLetters('ف', 'f');
addLetters('ق', 'q');
addLetters('ك', 'k');
addLetters('ل', 'l');
addLetters('م', 'm');
addLetters('ن', 'n');
addLetters('ة', 'a');
addLetters('و', 'w');
addLetters('يى', 'y');
// ء ئ ؤ are deliberately absent: dropped.

/** Arabic-Indic (٠-٩) and Eastern Arabic-Indic (۰-۹) digits to ASCII. */
function asciiDigits(input: string): string {
  return input.replace(/[٠-٩۰-۹]/g, (c) => {
    const code = c.charCodeAt(0);
    return String(code >= 0x06f0 ? code - 0x06f0 : code - 0x0660);
  });
}

/**
 * Invisible formatting characters: zero-width and directional marks (U+200B–U+200F), embeddings and overrides
 * (U+202A–U+202E), word joiner, invisible operators and isolates (U+2060–U+2069), and the BOM (U+FEFF). Nobody types
 * them on purpose; a copy from a chat or a screen often carries them.
 */
const INVISIBLE = /[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;

function dropInvisible(input: string): string {
  return input.replace(INVISIBLE, '');
}

/** Drop invisible formatting characters, trim, NFKC, lowercase, then map Arabic digits to ASCII. Does not validate. */
export function normalizeUsername(input: string): string {
  return asciiDigits(dropInvisible(input).trim().normalize('NFKC').toLowerCase());
}

/**
 * What is sent as a password: without invisible formatting characters (a pasted copy carries them), trimmed, with
 * Arabic-Indic digits as ASCII, so a password typed on the Arabic keyboard (١٢٣) matches the same one typed on the
 * Latin keyboard (123). Nothing else changes: no NFKC, no case folding (passwords are case-sensitive).
 */
export function normalizePassword(input: string): string {
  return asciiDigits(dropInvisible(input).trim());
}

/**
 * What may sit between the groups of a generated password as typed: whitespace, `-`, `_`, `.`, and the dashes a phone
 * or the Arabic keyboard puts in its place (soft hyphen, tatweel ـ, the Unicode hyphens and dashes U+2010–U+2015, the
 * minus sign, the two- and three-em dashes, the small and fullwidth hyphen-minus).
 */
const GROUP_SEPARATORS = /[\s\-_.­ـ‐-―−⸺⸻﹘﹣－]/g;

/**
 * A typed password in the form generatePassword makes (`fdvg-bp4j`, staff `rk47-mz29-qe83`), or null when it cannot
 * be one. Students type it without the hyphen, with a space or a dash in its place, or with a capital first letter
 * (the iOS keyboard): normalized (normalizePassword), lowercased, without separators, it must be exactly 8 or 12
 * characters of PASSWORD_ALPHABET, and comes back in groups of 4 joined by `-`.
 */
export function generatedPasswordForm(typed: string): string | null {
  const bare = normalizePassword(typed).toLowerCase().replace(GROUP_SEPARATORS, '');
  if (bare.length !== 8 && bare.length !== 12) return null;
  for (const c of bare) if (!PASSWORD_ALPHABET.includes(c)) return null;
  return bare.replace(/(.{4})(?=.)/g, '$1-');
}

/** On an already-normalized value. */
export function isValidUsername(username: string): boolean {
  return USERNAME_PATTERN.test(username);
}

/** The internal sign-in address for a username. Throws on an invalid username. */
export function usernameToEmail(username: string): string {
  if (!isValidUsername(username)) throw new Error('INVALID_USERNAME');
  return `${username}@${INTERNAL_EMAIL_DOMAIN}`;
}

function randomBytes(n: number): Uint8Array {
  return globalThis.crypto.getRandomValues(new Uint8Array(n));
}

/** Random password in groups of 4 joined by `-` (student: 2 groups, staff: 3). Rejection-sampled, no modulo bias. */
export function generatePassword(kind: AccountKind): string {
  const groups = kind === 'student' ? 2 : 3;
  const length = groups * 4;
  const size = PASSWORD_ALPHABET.length;
  const limit = 256 - (256 % size);
  let out = '';
  while (out.length < length) {
    for (const b of randomBytes(length * 2)) {
      if (b < limit && out.length < length) out += PASSWORD_ALPHABET[b % size];
    }
  }
  return out.replace(/(.{4})(?=.)/g, '$1-');
}

function transliterate(word: string): string {
  let out = '';
  for (const ch of asciiDigits(word)) {
    const mapped = LETTERS[ch];
    if (mapped !== undefined) {
      out += mapped;
      continue;
    }
    // Latin letters and digits pass through lowercased, minus diacritics. Anything else is dropped.
    out += ch
      .normalize('NFD')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
  }
  return out;
}

/** A valid username from a display name: first two words transliterated, joined by `.`. May be taken. */
export function suggestUsername(fullName: string): string {
  const words = fullName
    .split(/\s+/)
    .map(transliterate)
    .filter((w) => w.length > 0)
    .slice(0, 2);
  const joined = words.join('.').slice(0, SUGGESTION_MAX).replace(/\.+$/, '');
  return joined.length < 3 ? FALLBACK_USERNAME : joined;
}

export function accountKind(role: 'student' | 'supervisor' | 'admin'): AccountKind {
  return role === 'student' ? 'student' : 'staff';
}
