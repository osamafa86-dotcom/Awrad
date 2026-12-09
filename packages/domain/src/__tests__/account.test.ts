import { describe, expect, test } from 'vitest';
import {
  accountKind,
  generatedPasswordForm,
  generatePassword,
  isValidUsername,
  normalizePassword,
  normalizeUsername,
  suggestUsername,
  usernameToEmail,
} from '../account';

describe('normalizeUsername', () => {
  test.each([
    ['  Anas.T ', 'anas.t'],
    ['anas١٢', 'anas12'],
    ['ANAS۳', 'anas3'],
    ['Ａnas', 'anas'],
    ['ａｎａｓ１２', 'anas12'],
    ['\u2066anas.t\u2069', 'anas.t'],
  ])('normalizeUsername(%j) = %j', (input, expected) => {
    expect(normalizeUsername(input)).toBe(expected);
  });
});

describe('normalizePassword', () => {
  test.each([
    ['  ab١٢٣cd ', 'ab123cd'],
    ['۱۲۳۴', '1234'],
    ['Ab-C', 'Ab-C'],
    ['', ''],
    ['\u20661234-abcd\u2069', '1234-abcd'],
    ['\u200fab12\u200e', 'ab12'],
  ])('normalizePassword(%j) = %j', (input, expected) => {
    expect(normalizePassword(input)).toBe(expected);
  });

  test('changes nothing else: no NFKC, no case folding, inner spaces kept', () => {
    expect(normalizePassword('Ａb c')).toBe('Ａb c');
  });

  test('drops every invisible formatting character a copy can carry, wherever it sits', () => {
    const invisible = ['\u200b', '\u200c', '\u200d', '\u200e', '\u200f', '\u202a', '\u202b', '\u202c', '\u202d',
      '\u202e', '\u2060', '\u2061', '\u2062', '\u2063', '\u2064', '\u2065', '\u2066', '\u2067', '\u2068', '\u2069',
      '\ufeff'];
    for (const c of invisible) {
      expect(normalizePassword(`${c} rk47${c}-mz29 ${c}`)).toBe('rk47-mz29');
      expect(normalizeUsername(`${c}Anas${c}.t ${c}`)).toBe('anas.t');
    }
    // Neighbours of those ranges are kept: U+200A (hair space, inner), U+2070 (superscript zero).
    expect(normalizePassword('a\u200ab\u2070')).toBe('a\u200ab\u2070');
  });
});

describe('generatedPasswordForm', () => {
  test.each([
    ['fdvgbp4j', 'fdvg-bp4j'],
    ['fdvg-bp4j', 'fdvg-bp4j'],
    ['FDVG BP4J', 'fdvg-bp4j'],
    ['Fdvg-bp4j', 'fdvg-bp4j'],
    [' fdvg-bp4j ', 'fdvg-bp4j'],
    ['fdvg\u2013bp4j', 'fdvg-bp4j'], // en dash (a phone's smart punctuation)
    ['fdvg\u2014bp4j', 'fdvg-bp4j'], // em dash
    ['fdvg\u2010bp4j', 'fdvg-bp4j'], // Unicode hyphen
    ['fdvg\u2212bp4j', 'fdvg-bp4j'], // minus sign
    ['fdvg\u0640bp4j', 'fdvg-bp4j'], // Arabic tatweel, the dash on the Arabic keyboard
    ['fdvg\uff0dbp4j', 'fdvg-bp4j'], // fullwidth hyphen-minus
    ['fdvg_bp4j', 'fdvg-bp4j'],
    ['fdvg.bp4j', 'fdvg-bp4j'],
    ['fdvg - bp4j', 'fdvg-bp4j'],
    ['fdvg\u00a0bp4j', 'fdvg-bp4j'], // no-break space
    ['\u2066fdvg-bp4j\u2069', 'fdvg-bp4j'], // pasted with isolates
    ['fdvg-bp٤j', 'fdvg-bp4j'], // an Arabic-Indic digit
    ['rk47mz29qe83', 'rk47-mz29-qe83'], // staff: three groups
    ['RK47 MZ29 QE83', 'rk47-mz29-qe83'],
    ['rk47-mz29-qe83', 'rk47-mz29-qe83'],
  ])('generatedPasswordForm(%j) = %j', (typed, expected) => {
    expect(generatedPasswordForm(typed)).toBe(expected);
  });

  test.each([
    ['fdvgbp4jk', 'nine characters'],
    ['fdvgbp4', 'seven characters'],
    ['rk47mz29qe8', 'eleven characters'],
    ['rk47mz29qe834', 'thirteen characters'],
    ['fdvlbp4j', 'an l (not in the alphabet)'],
    ['fdv0bp4j', 'a 0 (not in the alphabet)'],
    ['fdv1bp4j', 'a 1 (not in the alphabet)'],
    ['fdvobp4j', 'an o (not in the alphabet)'],
    ['fdvibp4j', 'an i (not in the alphabet)'],
    ['fdvg/bp4j', 'another separator'],
    ['fdvg-bp4!', 'a symbol'],
    ['فدفغبب٤ج', 'Arabic letters'],
    ['', 'nothing'],
    ['   ', 'blanks'],
  ])('%j is not a generated password (%s): null', (typed) => {
    expect(generatedPasswordForm(typed)).toBeNull();
  });

  test('every generated password is its own generated form, typed any of the usual ways', () => {
    for (const kind of ['student', 'staff'] as const) {
      for (let i = 0; i < 50; i += 1) {
        const password = generatePassword(kind);
        expect(generatedPasswordForm(password)).toBe(password);
        expect(generatedPasswordForm(password.replace(/-/g, ''))).toBe(password);
        expect(generatedPasswordForm(password.replace(/-/g, ' ').toUpperCase())).toBe(password);
      }
    }
  });
});

describe('isValidUsername', () => {
  test.each(['abc', 'a.b-c_9', 'a'.repeat(30)])('accepts %j', (u) => {
    expect(isValidUsername(u)).toBe(true);
  });
  test.each(['ab', '.abc', '-abc', 'anas t', 'أنس', 'Anas', 'a'.repeat(31)])('rejects %j', (u) => {
    expect(isValidUsername(u)).toBe(false);
  });
});

describe('usernameToEmail', () => {
  test('appends the internal domain', () => {
    expect(usernameToEmail('anas.t')).toBe('anas.t@users.awrad.local');
  });
  test('throws on an invalid username', () => {
    expect(() => usernameToEmail('a b')).toThrow();
  });
});

describe('generatePassword', () => {
  const group = '[a-hj-km-np-z2-9]{4}';
  test('student password is two groups', () => {
    expect(generatePassword('student')).toMatch(new RegExp(`^${group}-${group}$`));
  });
  test('staff password is three groups', () => {
    const p = generatePassword('staff');
    expect(p).toMatch(new RegExp(`^${group}-${group}-${group}$`));
    expect(p).toHaveLength(14);
  });
  test('passwords are not repeated', () => {
    const set = new Set(Array.from({ length: 200 }, () => generatePassword('student')));
    expect(set.size).toBeGreaterThanOrEqual(190);
  });
});

describe('suggestUsername', () => {
  test('transliterates Arabic letter by letter', () => {
    expect(suggestUsername('أنس التجريبي')).toBe('ans.altjryby');
  });
  test('uses the first two words only, cut to 20 characters', () => {
    expect(suggestUsername('عبد الرحمن بن عوف')).toBe('abd.alrhmn');
    expect(suggestUsername('ظظظظظظظظظظظظ ظظظظظظظظظظظظ')).toHaveLength(20);
  });
  test('falls back to "student" when too short', () => {
    expect(suggestUsername('')).toBe('student');
    expect(suggestUsername('ء ؤ')).toBe('student');
  });
  test.each(['', 'ع', '١٢٣', 'Anas Ali', 'ـــ أنس ً', '😀 😀', 'عبد الله', '...'])(
    'result for %j is always a valid username',
    (name) => {
      expect(isValidUsername(suggestUsername(name))).toBe(true);
    },
  );
});

describe('accountKind', () => {
  test('student is student; supervisor and admin are staff', () => {
    expect(accountKind('student')).toBe('student');
    expect(accountKind('supervisor')).toBe('staff');
    expect(accountKind('admin')).toBe('staff');
  });
});
