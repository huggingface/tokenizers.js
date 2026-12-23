/**
 * Scanners for the GPT family of split patterns, which are faster than the equivalent regular
 * expressions. They look up the category of each character, and split based on those alone.
 */

// Every character is in exactly one category.
const UPPERCASE = 1;
const LOWERCASE = 2;
const CASELESS = 4;
const MARK = 8;
const NUMBER = 16;
const NEWLINE = 32;
const SPACE = 64;
const OTHER = 128;

const LETTER = UPPERCASE | LOWERCASE | CASELESS;

/** What each category matches, in the order of their values. The first match counts. */
const CATEGORIES = [
  /[\p{Lu}\p{Lt}]/u,
  /\p{Ll}/u,
  /\p{L}/u,
  /\p{M}/u,
  /\p{N}/u,
  /[\r\n]/u,
  /\p{White_Space}/u,
  /[^]/u,
];

/** The categories of the code points seen so far. Only the first two planes are kept. */
const known_categories = new Uint8Array(0x20000);

/** Returns the category of each UTF-16 unit, followed by a 0 that ends any run. */
function categorize(text: string): Uint8Array {
  const result = new Uint8Array(text.length + 1);
  for (let i = 0; i < text.length; ++i) {
    const code_point = text.codePointAt(i)!;
    let category = known_categories[code_point];
    if (!category) {
      const char = String.fromCodePoint(code_point);
      category = 1 << CATEGORIES.findIndex((pattern) => pattern.test(char));
      known_categories[code_point] = category;
    }
    result[i] = category;
    if (code_point > 0xffff) result[++i] = category;
  }
  return result;
}

interface Grammar {
  type: "gpt2" | "cl100k" | "qwen3_5" | "o200k";
  /** The most digits in one token. */
  max_digits: number;
}

const CONTRACTION = "(?:'[sS]|'[tT]|'[rR][eE]|'[vV][eE]|'[mM]|'[lL][lL]|'[dD])";
const SPACES = String.raw`\p{White_Space}+(?!\P{White_Space})|\p{White_Space}+`;

/** The grammars by the source of their compiled pattern. */
const GRAMMARS = new Map<string, Grammar>([
  // GPT-2, and the default of byte-level pre-tokenizers
  [
    String.raw`'s|'t|'re|'ve|'m|'ll|'d| ?\p{L}+| ?\p{N}+| ?[^\p{White_Space}\p{L}\p{N}]+|${SPACES}`,
    { type: "gpt2", max_digits: Infinity },
  ],
]);
for (const max_digits of [1, 3]) {
  const digits = max_digits === 1 ? "\\p{N}" : `\\p{N}{1,${max_digits}}`;
  // GPT-4, Llama 3 and Qwen
  GRAMMARS.set(
    String.raw`${CONTRACTION}|[^\r\n\p{L}\p{N}]?\p{L}+|${digits}| ?[^\p{White_Space}\p{L}\p{N}]+[\r\n]*|\p{White_Space}*[\r\n]+|${SPACES}`,
    { type: "cl100k", max_digits },
  );
  // Qwen 3.5
  GRAMMARS.set(
    String.raw`${CONTRACTION}|[^\r\n\p{L}\p{N}]?[\p{L}\p{M}]+|${digits}| ?[^\p{White_Space}\p{L}\p{M}\p{N}]+[\r\n]*|\p{White_Space}*[\r\n]+|${SPACES}`,
    { type: "qwen3_5", max_digits },
  );
  // GPT-4o and gpt-oss
  GRAMMARS.set(
    String.raw`[^\r\n\p{L}\p{N}]?[\p{Lu}\p{Lt}\p{Lm}\p{Lo}\p{M}]*[\p{Ll}\p{Lm}\p{Lo}\p{M}]+${CONTRACTION}?|[^\r\n\p{L}\p{N}]?[\p{Lu}\p{Lt}\p{Lm}\p{Lo}\p{M}]+[\p{Ll}\p{Lm}\p{Lo}\p{M}]*${CONTRACTION}?|${digits}| ?[^\p{White_Space}\p{L}\p{N}]+[\r\n/]*|\p{White_Space}*[\r\n]+|${SPACES}`,
    { type: "o200k", max_digits },
  );
}

/**
 * Splits text into all matches of a pattern, if it has a scanner.
 * @param text The text to split.
 * @param pattern The compiled pattern.
 * @returns The matches, which cover the whole text, or `undefined` if there is no scanner.
 */
export function scan(text: string, pattern: RegExp): string[] | undefined {
  const grammar =
    pattern.flags === "gu" ? GRAMMARS.get(pattern.source) : undefined;
  if (!grammar) return undefined;

  const { type, max_digits } = grammar;
  const is_gpt2 = type === "gpt2";
  const is_o200k = type === "o200k";
  const word = is_gpt2 || type === "cl100k" ? LETTER : LETTER | MARK;
  const punctuation = type === "qwen3_5" ? OTHER : OTHER | MARK;
  const contraction = is_gpt2
    ? /'(?:[stmd]|re|ve|ll)/y
    : /'(?:[stmd]|re|ve|ll)/iy;
  const categories = categorize(text);

  const next = (index: number): number =>
    index + (text.codePointAt(index)! > 0xffff ? 2 : 1);

  const skip = (index: number, wanted: number): number => {
    while (categories[index] & wanted) ++index;
    return index;
  };

  const skip_contraction = (index: number): number => {
    if (text[index] !== "'") return index;
    contraction.lastIndex = index;
    return contraction.test(text) ? contraction.lastIndex : index;
  };

  /** Returns the end of the last wanted character in a range, or 0. */
  const end_of_last = (start: number, end: number, wanted: number): number => {
    while (end > start && !(categories[end - 1] & wanted)) --end;
    return end > start ? end : 0;
  };

  const find_end = (start: number): number => {
    let end = is_o200k ? start : skip_contraction(start);
    if (end > start) return end;

    // A word may follow a space, or in newer patterns anything except a newline or number.
    const after_space = text[start] === " " ? start + 1 : start;
    const word_start =
      is_gpt2 || categories[start] & (word | NUMBER | NEWLINE)
        ? after_space
        : next(start);
    if (categories[word_start] & word) {
      if (!is_o200k) return skip(word_start, word);

      // Uppercase and then lowercase. Caseless letters and marks count as both.
      end = skip(word_start, word & ~LOWERCASE);
      end =
        categories[end] & LOWERCASE
          ? skip(end, word & ~UPPERCASE)
          : end_of_last(word_start, end, CASELESS | MARK) || end;
      return skip_contraction(end);
    }

    end = is_gpt2 ? after_space : start;
    if (categories[end] & NUMBER) {
      for (let i = 0; i < max_digits && categories[end] & NUMBER; ++i) {
        end = next(end);
      }
      return end;
    }

    end = skip(after_space, punctuation);
    if (end > after_space) {
      if (is_gpt2) return end;
      while (categories[end] & NEWLINE || (is_o200k && text[end] === "/")) {
        ++end;
      }
      return end;
    }

    // Whitespace ends after its last newline. If it has none, its last character is left for
    // whatever comes next.
    end = skip(start, NEWLINE | SPACE);
    const after_newline = is_gpt2 ? 0 : end_of_last(start, end, NEWLINE);
    if (after_newline) return after_newline;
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
