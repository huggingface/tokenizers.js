/**
 * Scanners for the GPT family of split patterns, which are faster than the equivalent regular
 * expressions. Each character is first given its classes. The splits then follow from those
 * alone, so that text in any script takes the same path.
 */

// The classes of a character. Every character has at least one.
/** `\p{L}` */
const LETTER = 1;
/** What an o200k word may start with: `[\p{Lu}\p{Lt}\p{Lm}\p{Lo}\p{M}]` */
const UPPER = 2;
/** What an o200k word may end with: `[\p{Ll}\p{Lm}\p{Lo}\p{M}]` */
const LOWER = 4;
/** `\p{N}` */
const NUMBER = 8;
/** `\p{White_Space}` */
const SPACE = 16;
/** `[\r\n]` */
const NEWLINE = 32;
/** `[^\p{L}\p{N}\p{White_Space}]`, which includes marks */
const OTHER = 64;
/** Set in addition on the second half of a surrogate pair. */
const LOW_SURROGATE = 128;

/** `[\p{L}\p{M}]` */
const LETTER_OR_MARK = UPPER | LOWER;

const CLASSES: [RegExp, number][] = [
  [/\p{L}/u, LETTER],
  [/[\p{Lu}\p{Lt}\p{Lm}\p{Lo}\p{M}]/u, UPPER],
  [/[\p{Ll}\p{Lm}\p{Lo}\p{M}]/u, LOWER],
  [/\p{N}/u, NUMBER],
  [/\p{White_Space}/u, SPACE],
  [/[\r\n]/u, NEWLINE],
  [/[^\p{L}\p{N}\p{White_Space}]/u, OTHER],
];

/** The classes of the code points seen so far, or 0. Covers the first two planes. */
const known_classes = new Uint8Array(0x20000);

function find_classes(code_point: number): number {
  const char = String.fromCodePoint(code_point);
  let classes = 0;
  for (const [pattern, value] of CLASSES) {
    if (pattern.test(char)) classes |= value;
  }
  if (code_point < known_classes.length) known_classes[code_point] = classes;
  return classes;
}

/** Returns the classes of each UTF-16 unit, followed by a 0 that ends any run. */
function classify(text: string): Uint8Array {
  const result = new Uint8Array(text.length + 1);
  for (let i = 0; i < text.length; ++i) {
    let code_point = text.charCodeAt(i);
    if (code_point >= 0xd800 && code_point <= 0xdbff) {
      code_point = text.codePointAt(i);
    }
    const classes = known_classes[code_point] || find_classes(code_point);
    result[i] = classes;
    if (code_point > 0xffff) result[++i] = classes | LOW_SURROGATE;
  }
  return result;
}

/** Describes one split pattern. */
interface Grammar {
  /** `gpt2` only allows a space before a word. The others allow most characters. */
  type: "gpt2" | "cl100k" | "o200k";
  /** The most digits in one token. */
  max_digits: number;
  /** Whether words may contain marks. Always the case for `o200k`. */
  marks?: boolean;
}

const SPACES = String.raw`\s+(?!\S)|\s+`;
const CONTRACTIONS = "'s|'t|'re|'ve|'m|'ll|'d";
const O200K_WORDS = [
  String.raw`[^\r\n\p{L}\p{N}]?[\p{Lu}\p{Lt}\p{Lm}\p{Lo}\p{M}]*[\p{Ll}\p{Lm}\p{Lo}\p{M}]+`,
  String.raw`[^\r\n\p{L}\p{N}]?[\p{Lu}\p{Lt}\p{Lm}\p{Lo}\p{M}]+[\p{Ll}\p{Lm}\p{Lo}\p{M}]*`,
]
  .map((word) => `${word}(?i:${CONTRACTIONS})?|`)
  .join("");

/** The pattern of GPT-2, which byte-level pre-tokenizers use by default. */
export const GPT2_PATTERN =
  String.raw`${CONTRACTIONS}| ?\p{L}+| ?\p{N}+| ?[^\s\p{L}\p{N}]+|` + SPACES;

/** What comes before and after the digits in the other patterns. */
const TEMPLATES: [string, string, Omit<Grammar, "max_digits">][] = [
  // GPT-4, Llama 3 and Qwen
  [
    String.raw`(?i:${CONTRACTIONS})|[^\r\n\p{L}\p{N}]?\p{L}+|`,
    String.raw`| ?[^\s\p{L}\p{N}]+[\r\n]*|\s*[\r\n]+|` + SPACES,
    { type: "cl100k" },
  ],
  // Qwen 3.5
  [
    String.raw`(?i:${CONTRACTIONS})|[^\r\n\p{L}\p{N}]?[\p{L}\p{M}]+|`,
    String.raw`| ?[^\s\p{L}\p{M}\p{N}]+[\r\n]*|\s*[\r\n]+|` + SPACES,
    { type: "cl100k", marks: true },
  ],
  // GPT-4o and gpt-oss
  [
    O200K_WORDS,
    String.raw`| ?[^\s\p{L}\p{N}]+[\r\n/]*|\s*[\r\n]+|` + SPACES,
    { type: "o200k" },
  ],
];

const MAX_DIGITS = new Map([
  [String.raw`\p{N}`, 1],
  [String.raw`\p{N}{1,2}`, 2],
  [String.raw`\p{N}{1,3}`, 3],
  [String.raw`\p{N}+`, Infinity],
]);

function find_grammar(regex: string): Grammar | undefined {
  if (regex === GPT2_PATTERN) return { type: "gpt2", max_digits: Infinity };
  for (const [before, after, grammar] of TEMPLATES) {
    if (!regex.startsWith(before) || !regex.endsWith(after)) continue;
    const digits = regex.slice(before.length, -after.length);
    const max_digits = MAX_DIGITS.get(digits);
    if (max_digits) return { ...grammar, max_digits };
  }
  return undefined;
}

/** Returns the length of the contraction at `start`, such as `'s` or `'ll`, or 0. */
function contraction_length(
  text: string,
  start: number,
  ignore_case: boolean,
): number {
  if (text[start] !== "'") return 0;
  let letters = text.slice(start + 1, start + 3);
  if (ignore_case) letters = letters.toLowerCase();
  if (letters === "re" || letters === "ve" || letters === "ll") return 3;
  return letters && "stmd".includes(letters[0]) ? 2 : 0;
}

/** Splits text the way that all matches of the pattern would. They leave no gaps. */
function split(text: string, { type, max_digits, marks }: Grammar): string[] {
  const is_gpt2 = type === "gpt2";
  const is_o200k = type === "o200k";
  const word = is_o200k || marks ? LETTER_OR_MARK : LETTER;
  const classes = classify(text);

  /** Skips characters for as long as they have any of the given classes. */
  const skip = (index: number, wanted: number): number => {
    while (classes[index] & wanted) ++index;
    return index;
  };

  const find_end = (start: number): number => {
    const first = classes[start];
    if (!is_o200k) {
      const length = contraction_length(text, start, !is_gpt2);
      if (length) return start + length;
    }

    // One character may come before a word: a space, or in newer patterns anything
    // except a newline or number.
    const after_space = text[start] === " " ? start + 1 : start;
    let index = after_space;
    if (!is_gpt2 && !(first & (word | NUMBER | NEWLINE))) {
      index = skip(start + 1, LOW_SURROGATE);
    }
    if (classes[index] & word) {
      if (!is_o200k) return skip(index, word);

      // A word is a run of UPPER and then one of LOWER. If the second is empty,
      // the word ends after the last character that is also LOWER, if any.
      let end = index;
      let last_lower = 0;
      for (; classes[end] & UPPER; ++end) {
        if (classes[end] & LOWER) last_lower = end + 1;
      }
      if (classes[end] & LOWER) end = skip(end, LOWER);
      else if (last_lower) end = last_lower;
      return end + contraction_length(text, end, true);
    }

    index = is_gpt2 ? after_space : start;
    if (classes[index] & NUMBER) {
      for (let count = 0; classes[index] & NUMBER; ++index) {
        if (!(classes[index] & LOW_SURROGATE) && ++count > max_digits) break;
      }
      return index;
    }

    index = after_space;
    if (classes[index] & OTHER) {
      while (classes[index] & OTHER && !(marks && classes[index] & word)) {
        ++index;
      }
      if (is_gpt2) return index;
      while (classes[index] & NEWLINE || (is_o200k && text[index] === "/")) {
        ++index;
      }
      return index;
    }

    const end = skip(start, SPACE);
    if (!is_gpt2) {
      // Newlines end a token, together with any whitespace before them.
      for (let i = end; i > start; --i) {
        if (classes[i - 1] & NEWLINE) return i;
      }
    }
    // Leave the last whitespace character for whatever comes next.
    return end < text.length && end - start > 1 ? end - 1 : end;
  };

  const tokens: string[] = [];
  for (let start = 0; start < text.length; ) {
    const end = find_end(start);
    tokens.push(text.slice(start, end));
    start = end;
  }
  return tokens;
}

// Keyed by the compiled pattern, so that replacing a pre-tokenizer's pattern has an effect.
const grammars = new WeakMap<RegExp, Grammar>();

/**
 * Lets `scan` handle a compiled pattern, if there is a scanner for it.
 * @param pattern The compiled pattern.
 * @param regex The pattern as written in the tokenizer's configuration.
 */
export function register_pattern(pattern: RegExp, regex: string): void {
  const grammar = find_grammar(regex);
  if (grammar) grammars.set(pattern, grammar);
}

/**
 * Splits text into all matches of a pattern, if it has a scanner.
 * @param text The text to split.
 * @param pattern The compiled pattern.
 * @returns The matches, which cover the whole text, or `undefined` if there is no scanner.
 */
export function scan(text: string, pattern: RegExp): string[] | undefined {
  const grammar = grammars.get(pattern);
  return grammar && split(text, grammar);
}
