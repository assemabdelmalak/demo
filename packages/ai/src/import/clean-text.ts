import { type Locale, westernDigits } from '@radd/shared';

/**
 * What the model copied is text from a stranger's photo: hidden characters go, and so does what
 * looks like a person's contact details, before anything is stored (ADR-077).
 */

/** Half of a character that takes two (`Cs`) is one that PostgreSQL refuses to store. */
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Cs}]/gu;

/** One line, single spaces, no control or direction characters. */
export function cleanText(text: string): string {
  return text
    .normalize('NFC')
    .replace(/\s/gu, ' ')
    .replace(INVISIBLE, '')
    .replace(/ {2,}/g, ' ')
    .trim();
}

const EMAIL = /[^\s@]+@[^\s@]+\.\p{L}{2,}/u;
const ADDRESS_ON_THE_WEB = /https?:|www\.|(?<!\p{L})[\w-]+\.(?:com|net|org|me|lb|co)(?!\p{L})/iu;
const HANDLE = /(?<![\p{L}\d])@[\w.]{3,}/u;
/** +961 3 123 456, 03/123456, 01-234567, 70 123 456, 1234 as a hotline is left. */
const PHONES = [
  /(?:\+|(?<!\d)00)\s?\d(?:[\s\-./()]{0,2}\d){6,}/u,
  /(?<![\d.,])0\d[\s\-./]{0,3}\d{3}[\s\-.]?\d{3}(?![\d.,]?\d)/u,
  /(?<![\d.,])(?:7[01689]|81)[\s\-./]{0,3}\d{3}[\s-]?\d{3}(?![.,]?\d)/u,
  /(?:tel|phone|mobile|whats?app|call|delivery|هاتف|تلفون|واتس\s?[اأ]ب|خليوي|دليفري)\D{0,12}\d(?:[\s\-./]?\d){4,}/iu,
];

/** A phone number, an e-mail or web address, or an account name. */
export function holdsContact(text: string): boolean {
  const plain = westernDigits(text);
  return [EMAIL, ADDRESS_ON_THE_WEB, HANDLE, ...PHONES].some((pattern) => pattern.test(plain));
}

const STREET =
  /(?<!\p{L})(?:street|st\.|avenue|ave\.|road|highway|building|bldg|floor|facing|near|rue|immeuble|[eé]tage|شارع|طريق|[أا]وتوستراد|بناي[ةه]|مبنى|طابق|مقابل|قرب|خلف)(?!\p{L})/iu;

/** For lines that belong to no dish, where "facing the bank" is an address and never food. */
export const holdsAddress = (text: string): boolean => STREET.test(text);

/** The text without the sentences that hold contact details. */
export function withoutContacts(text: string): string {
  if (!holdsContact(text)) return text;
  const kept = text
    .split(/(?<=[!?؟;؛|•])\s*|(?<=\.)\s+/u)
    .filter((sentence) => !holdsContact(sentence))
    .join(' ')
    .trim();
  // A number can run over two sentences: then nothing of it is kept.
  return holdsContact(kept) ? '' : kept;
}

/** The text in at most `max` characters, and whether some of it had to go. */
export function cutText(text: string, max: number): { text: string; cut: boolean } {
  if (text.length <= max) return { text, cut: false };
  // Never half of a character that takes two.
  const short = text.slice(0, max).replace(/[\ud800-\udbff]$/, '');
  return { text: short.trimEnd(), cut: true };
}

/** The language, corrected by the script it is written in: the model sometimes mixes them up. */
export function languageOf(text: string, said: Locale): Locale {
  const arabic = text.match(/\p{Script=Arabic}/gu)?.length ?? 0;
  const latin = text.match(/\p{Script=Latin}/gu)?.length ?? 0;
  if (arabic > latin) return 'ar';
  return latin > arabic && said === 'ar' ? 'en' : said;
}
