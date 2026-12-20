import { ReplacePattern } from "@static/tokenizer";

// Oniguruma permits bare script properties such as `\p{Han}`; JavaScript requires
// `\p{Script=Han}`. Retry without relying on engine-specific SyntaxError messages.
const compile_unicode_regexp = (source: string, flags: string): RegExp => {
  try {
    return new RegExp(source, flags);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;

    const property_names = new Map<string, string>();
    const rewritten = source.replace(
      /(\\[pP])\{([^}=]+)\}/g,
      (text, p, n, offset) => {
        // Skip escaped property-like text (for example `\\p{Han}` in RegExp source).
        let preceding_backslashes = 0;
        for (let i = offset - 1; i >= 0 && source[i] === "\\"; --i) {
          ++preceding_backslashes;
        }
        if (preceding_backslashes % 2 === 1) return text;

        let property_name = property_names.get(n);
        if (property_name === undefined) {
          try {
            new RegExp(`\\p{${n}}`, "u");
            property_name = n;
          } catch {
            property_name = `Script=${n}`;
          }
          property_names.set(n, property_name);
        }
        return `${p}{${property_name}}`;
      },
    );

    if (rewritten === source) throw error;
    try {
      return new RegExp(rewritten, flags);
    } catch {
      throw error;
    }
  }
};

export const cleanup_rules = [
  [" .", "."],
  [" ?", "?"],
  [" !", "!"],
  [" ,", ","],
  [" ' ", "'"],
  [" n't", "n't"],
  [" 'm", "'m"],
  [" 's", "'s"],
  [" 've", "'ve"],
  [" 're", "'re"],
] as const;

/**
 * Clean up a list of simple English tokenization artifacts like spaces before punctuations and abbreviated forms.
 * @param text The text to clean up.
 * @returns The cleaned up text.
 */
export const clean_up_tokenization = (text: string): string =>
  cleanup_rules.reduce(
    (result, [from, to]) => result.replaceAll(from, to),
    text,
  );

// Rust's WordPiece and CTC decoders share one extra contraction rule.
// Transformers' final clean_up_tokenization_spaces pass leaves " do not" alone.
export function clean_up_wordpiece(token: string): string {
  if (!token.includes(" ")) return token;
  return clean_up_tokenization(token).replaceAll(" do not", " don't");
}

/**
 * Helper method to construct a pattern from a config object.
 * @param pattern The pattern object.
 * @param invert Whether to invert the pattern.
 * @returns The compiled pattern.
 */

export const create_pattern = (
  pattern: ReplacePattern,
  invert: boolean = true,
): RegExp | null => {
  if (pattern.Regex !== undefined) {
    // Tokenizer `Regex` patterns are authored for the Rust `tokenizers` crate (Oniguruma).
    // Translate their syntax and Unicode semantics into a JavaScript `RegExp` (with the 'u'
    // flag); rewrites are verified against Python `tokenizers` (see tests/py/).
    const regex = rewrite_oniguruma_to_js(
      normalize_bloom_split_char_class(pattern.Regex),
    );

    return compile_unicode_regexp(regex, "gu");
  } else if (pattern.String !== undefined) {
    const escaped = escape_reg_exp(pattern.String);
    // NOTE: if invert is true, we wrap the pattern in a group so that it is kept when performing .split()
    return new RegExp(invert ? escaped : `(${escaped})`, "gu");
  } else {
    console.warn("Unknown pattern type:", pattern);
    return null;
  }
};

// Oniguruma's word characters are Alphabetic | Mark | Decimal_Number | Connector_Punctuation.
// Standalone shorthands (\w, \W, \b, \B, \p{Word}) additionally include the Latin-1
// superscripts and fractions from its ASCII-range ctype table; shorthands written inside a
// character class use only the pure Unicode properties.
const UNICODE_WORD_CHARS_IN_CLASS = "\\p{Alphabetic}\\p{M}\\p{Nd}\\p{Pc}";
const UNICODE_WORD_CHARS = `${UNICODE_WORD_CHARS_IN_CLASS}\\u00B2\\u00B3\\u00B9\\u00BC-\\u00BE`;
const UNICODE_WORD_CLASS = `[${UNICODE_WORD_CHARS}]`;
const UNICODE_NON_WORD_CLASS = `[^${UNICODE_WORD_CHARS}]`;
const UNICODE_WORD_BOUNDARY = `(?:(?<!${UNICODE_WORD_CLASS})(?=${UNICODE_WORD_CLASS})|(?<=${UNICODE_WORD_CLASS})(?!${UNICODE_WORD_CLASS}))`;
const UNICODE_NON_WORD_BOUNDARY = `(?:(?<!${UNICODE_WORD_CLASS})(?!${UNICODE_WORD_CLASS})|(?<=${UNICODE_WORD_CLASS})(?=${UNICODE_WORD_CLASS}))`;

// Oniguruma line anchors only recognize \n as a line break; JavaScript's 'm' flag would also
// anchor around \r, U+2028, and U+2029, so ^/$ are rewritten instead of using the flag.
const LINE_START_ANCHOR = "(?:(?<![\\s\\S])|(?<=\\n))";
const LINE_END_ANCHOR = "(?:(?=\\n)|(?![\\s\\S]))";

// Oniguruma \h is a hexadecimal digit (Ruby syntax), not horizontal whitespace.
const HEX_DIGIT_CHARS = "0-9A-Fa-f";

// Escape sequences rewritten outside character classes.
const ESCAPE_REWRITES = new Map<string, string>([
  ["A", "(?<![\\s\\S])"],
  ["z", "(?![\\s\\S])"],
  ["Z", "(?=\\n?(?![\\s\\S]))"], // \Z permits a single optional final \n (not \r\n)
  ["h", `[${HEX_DIGIT_CHARS}]`],
  ["H", `[^${HEX_DIGIT_CHARS}]`],
  ["w", UNICODE_WORD_CLASS],
  ["W", UNICODE_NON_WORD_CLASS],
  ["d", "\\p{Nd}"],
  ["D", "\\P{Nd}"],
  ["s", "\\p{White_Space}"], // JS \s wrongly adds U+FEFF and misses \x85
  ["S", "\\P{White_Space}"],
  ["b", UNICODE_WORD_BOUNDARY],
  ["B", UNICODE_NON_WORD_BOUNDARY],
  ["a", "\\x07"],
  ["e", "\\x1B"],
]);

// Escape sequences rewritten inside character classes. \b stays a backspace here. \W and \H
// are complements of unions, which JavaScript cannot express inside a class, so they are
// represented as complete character-set atoms and composed structurally below.
const CLASS_ESCAPE_REWRITES = new Map<string, string>([
  ["h", HEX_DIGIT_CHARS],
  ["w", UNICODE_WORD_CHARS_IN_CLASS],
  ["d", "\\p{Nd}"],
  ["D", "\\P{Nd}"],
  ["s", "\\p{White_Space}"],
  ["S", "\\P{White_Space}"],
  ["a", "\\x07"],
  ["e", "\\x1B"],
]);

// Complement classes for shorthands lifted out of positive character classes.
const CLASS_COMPLEMENT_ALTERNATIVES = new Map<string, string>([
  ["W", `[^${UNICODE_WORD_CHARS_IN_CLASS}]`],
  ["H", `[^${HEX_DIGIT_CHARS}]`],
]);

// Escapes of literal whitespace characters (e.g. a backslash followed by a real newline),
// which Oniguruma accepts but JavaScript's 'u' flag rejects.
const RAW_WHITESPACE_ESCAPES = new Map<string, string>([
  ["\n", "\\n"],
  ["\r", "\\r"],
  ["\t", "\\t"],
  ["\f", "\\f"],
  ["\v", "\\v"],
]);

// POSIX bracket expressions ([:name:]) -> JavaScript class fragments.
const POSIX_CLASS_FRAGMENTS = new Map<string, string>([
  ["alpha", "\\p{Alphabetic}"],
  ["alnum", "\\p{Alphabetic}\\p{Nd}"],
  ["digit", "\\p{Nd}"],
  ["lower", "\\p{Lowercase}"],
  ["upper", "\\p{Uppercase}"],
  ["space", "\\p{White_Space}"],
  ["blank", "\\t\\p{Zs}"],
  ["punct", "\\p{P}\\p{S}"],
  ["cntrl", "\\p{Cc}"],
  ["word", UNICODE_WORD_CHARS_IN_CLASS],
  ["xdigit", HEX_DIGIT_CHARS],
]);

// Punctuation that JavaScript's 'u' flag allows to be escaped. Any other escaped punctuation
// is an Oniguruma identity escape (e.g. \# or \"), whose backslash must be dropped.
const JS_SYNTAX_CHARS = "^$\\.*+?()[]{}|/";

// Group prefixes that must be copied verbatim (their letters are syntax, not literals).
const GROUP_PREFIX_RE = /^\(\?(?:<[=!]|<[A-Za-z_][A-Za-z0-9_]*>|[:=!>])/;

// Braced escape sequences, consumed as a single token: \p{..}, \P{..}, \x{..}, \u{..}.
const BRACED_ESCAPE_RE = /^\\([pPxu])\{([^}]*)\}/;

// Quantifier braces. Oniguruma also accepts {,m} as {0,m}; bare braces that don't form a
// quantifier are literal characters.
const QUANTIFIER_BRACE_RE = /^\{(\d+(?:,\d*)?|,\d+)\}/;

const POSIX_BRACKET_RE = /^\[:(\^?)(\p{Alphabetic}+):\]/u;
const EMPTY_NEGATED_POSIX_BRACKET_RE = /^\[:\^:\]/;
const UNSUPPORTED_POSIX_BRACKET_RE = /^\[(?:\.[^\]]*\.\]|=[^\]]*=\])/;
const FIXED_WIDTH_ESCAPE_RE =
  /^(?:\\x[0-9A-Fa-f]{2}|\\u[0-9A-Fa-f]{4}|\\c[A-Za-z])/;

const is_ascii_letter = (char: string): boolean =>
  (char >= "A" && char <= "Z") || (char >= "a" && char <= "z");

const character_at = (text: string, index: number): string =>
  String.fromCodePoint(text.codePointAt(index)!);

const get_ascii_folded_hex_atom = (hex: string): string | null => {
  // Oniguruma permits at most eight digits for a single braced code point.
  if (!/^[0-9A-Fa-f]{1,8}$/.test(hex)) return null;

  const code_point = Number.parseInt(hex, 16);
  if (code_point > 0x7f) return null;
  const letter = String.fromCharCode(code_point);
  return is_ascii_letter(letter)
    ? `[${letter.toLowerCase()}${letter.toUpperCase()}]`
    : null;
};

// Used to override the default invalid regex of the Bloom pretokenizer:
// ` ?[^(\\s|[.,!?…。，、।۔،])]+`.
// For more information, see https://github.com/huggingface/transformers.js/issues/94
const normalize_bloom_split_char_class = (regex: string): string =>
  regex.replace(/\[\^\(\\s\|\[([^\]]+)\]\)\]/g, "[^()|\\s$1]");

const ANY_CODE_POINT = "[\\s\\S]";
const MAX_CHARACTER_CLASS_NESTING_DEPTH = 256;

// `range` awaits its right endpoint; after `complete_range`, a following hyphen is literal.
type CharacterClassTail = "scalar" | "set" | "range" | "complete_range" | null;

type CharacterClassOperand = {
  fragment: string;
  alternatives: string[];
  tail: CharacterClassTail;
  contains_complex_set: boolean;
};

type ParsedCharacterClass = {
  atom: string;
  end: number;
  negated: boolean;
  contains_complex_set: boolean;
  contains_nested_negated_complex_set: boolean;
};

const create_character_class_operand = (): CharacterClassOperand => ({
  fragment: "",
  alternatives: [],
  tail: null,
  contains_complex_set: false,
});

const throw_character_class_range_error = (index: number): never => {
  throw new SyntaxError(
    `Unsupported range with a set-valued character-class operand at index ${index}`,
  );
};

const add_character_class_atom = (
  operand: CharacterClassOperand,
  atom: string,
  index: number,
  contains_complex_set = true,
): void => {
  if (operand.tail === "range") throw_character_class_range_error(index);
  operand.alternatives.push(atom);
  operand.tail = "set";
  operand.contains_complex_set =
    operand.contains_complex_set || contains_complex_set;
};

const append_character_class_fragment = (
  operand: CharacterClassOperand,
  fragment: string,
  set_valued = false,
  index = -1,
): void => {
  if (set_valued && operand.tail === "range") {
    throw_character_class_range_error(index);
  }
  if (operand.tail === "range") {
    operand.fragment += fragment;
    operand.tail = "complete_range";
    return;
  }
  operand.fragment += fragment;
  operand.tail = set_valued ? "set" : "scalar";
  operand.contains_complex_set = operand.contains_complex_set || set_valued;
};

const rewrite_character_class_escape = (
  regex: string,
  index: number,
  operand: CharacterClassOperand,
): number => {
  const braced = BRACED_ESCAPE_RE.exec(regex.slice(index));
  if (braced) {
    const [text, kind, body] = braced;
    if (kind === "P" && body === "Word") {
      add_character_class_atom(
        operand,
        `[^${UNICODE_WORD_CHARS_IN_CLASS}]`,
        index,
      );
    } else {
      const replacement =
        kind === "x"
          ? `\\u{${body}}`
          : kind === "p" && body === "Word"
            ? UNICODE_WORD_CHARS_IN_CLASS
            : text;
      append_character_class_fragment(
        operand,
        replacement,
        kind === "p" || kind === "P",
        index,
      );
    }
    return index + text.length;
  }

  // These escapes are one source atom even though their spelling spans several code units.
  // Consuming them whole is important for deciding whether a following hyphen starts a range.
  const fixed_width = FIXED_WIDTH_ESCAPE_RE.exec(regex.slice(index));
  if (fixed_width) {
    append_character_class_fragment(operand, fixed_width[0]);
    return index + fixed_width[0].length;
  }

  if (index + 1 >= regex.length) {
    throw new SyntaxError(
      `Unterminated escape in character class at index ${index}`,
    );
  }

  const next = character_at(regex, index + 1);
  const next_end = index + 1 + next.length;
  const raw_whitespace = RAW_WHITESPACE_ESCAPES.get(next);
  if (raw_whitespace !== undefined) {
    append_character_class_fragment(operand, raw_whitespace);
    return next_end;
  }

  const complement = CLASS_COMPLEMENT_ALTERNATIVES.get(next);
  if (complement !== undefined) {
    add_character_class_atom(operand, complement, index);
    return next_end;
  }

  const rewrite = CLASS_ESCAPE_REWRITES.get(next);
  let replacement: string;
  let set_valued = false;
  if (rewrite !== undefined) {
    replacement = rewrite;
    set_valued = next !== "a" && next !== "e";
  } else if (/[A-Za-z0-9]/.test(next)) {
    // Real escape classes, backreferences, \xNN, \uNNNN, \cX, etc.
    replacement = `\\${next}`;
  } else if (JS_SYNTAX_CHARS.includes(next) || next === "-") {
    replacement = `\\${next}`;
  } else {
    // Preserve the escaped token as a literal without allowing it to become syntax. In
    // particular, `\&\&` must not be reinterpreted as the intersection operator.
    replacement = next;
  }
  append_character_class_fragment(operand, replacement, set_valued, index);
  return next_end;
};

const compile_character_set_union = (pieces: string[]): string => {
  if (pieces.length === 1) return pieces[0];

  // All union branches are membership predicates; exactly one shared atom consumes the code
  // point. This avoids ambiguous consuming paths when branches overlap (e.g. `[\W!]`).
  return `(?:(?=(?:${pieces.join("|")}))${ANY_CODE_POINT})`;
};

const compile_character_class_operand = (
  operand: CharacterClassOperand,
): string => {
  const pieces =
    operand.fragment.length === 0
      ? operand.alternatives
      : [`[${operand.fragment}]`, ...operand.alternatives];
  return compile_character_set_union(pieces);
};

// Oniguruma resolves character-class set operations before applying inline case folding.
// Compute the missing ASCII counterparts from the completed positive expression so nested
// operands are not folded independently. Full Unicode folding remains intentionally out of
// scope for the existing compatibility strategy.
const get_ascii_fold_additions = (positive_atom: string): string => {
  const membership = compile_unicode_regexp(`^(?:${positive_atom})$`, "u");
  let additions = "";

  for (let offset = 0; offset < 26; ++offset) {
    const upper = String.fromCharCode(0x41 + offset);
    const lower = String.fromCharCode(0x61 + offset);
    const has_upper = membership.test(upper);
    const has_lower = membership.test(lower);

    if (has_upper !== has_lower) additions += has_upper ? lower : upper;
  }
  return additions;
};

// Parses a balanced Oniguruma character class and returns a JavaScript atom matching exactly
// one Unicode code point. Intersection has lower precedence than union, so each `&&` operand
// is first compiled as a union; lookaheads then test all operands at the same input position.
const parse_character_class = (
  regex: string,
  start: number,
  ascii_fold: boolean,
  apply_ascii_fold = true,
  nesting_depth = 1,
): ParsedCharacterClass => {
  if (nesting_depth > MAX_CHARACTER_CLASS_NESTING_DEPTH) {
    throw new SyntaxError(
      `Maximum character-class nesting depth of ${MAX_CHARACTER_CLASS_NESTING_DEPTH} exceeded at index ${start}`,
    );
  }

  let i = start + 1;
  const negated = regex[i] === "^";
  if (negated) ++i;
  const first_content_index = i;

  const operands: CharacterClassOperand[] = [create_character_class_operand()];
  let operand = operands[0];
  let contains_nested_negated_complex_set = false;

  while (i < regex.length) {
    const char = character_at(regex, i);

    if (char === "\\") {
      i = rewrite_character_class_escape(regex, i, operand);
      continue;
    }

    if (char === "]") {
      if (i === first_content_index) {
        append_character_class_fragment(operand, "\\]");
        ++i;
        continue;
      }

      if (operand.tail === null) {
        if (operands.length > 1) {
          throw new SyntaxError(
            `Malformed character-class intersection with an empty operand at index ${i}`,
          );
        }
        throw new SyntaxError(`Empty character class at index ${start}`);
      }

      const contains_complex_set = operands.some(
        (candidate) => candidate.contains_complex_set,
      );
      if (
        negated &&
        operands.length > 1 &&
        contains_nested_negated_complex_set
      ) {
        throw new SyntaxError(
          `Unsupported outer-negated character-class intersection with a nested negated class containing a Unicode property, POSIX class, or shorthand at index ${start}`,
        );
      }

      const first_atom = compile_character_class_operand(operands[0]);
      let positive_atom = first_atom;
      if (operands.length > 1) {
        let lookaheads = "";
        for (let j = 1; j < operands.length; ++j) {
          lookaheads += `(?=${compile_character_class_operand(operands[j])})`;
        }
        positive_atom = `(?:${lookaheads}${first_atom})`;
      }

      const is_direct_class =
        operands.length === 1 && operand.alternatives.length === 0;
      let direct_fragment = operand.fragment;
      if (ascii_fold && apply_ascii_fold) {
        const additions = get_ascii_fold_additions(positive_atom);
        if (additions.length > 0) {
          if (is_direct_class) {
            direct_fragment += additions;
            positive_atom = `[${direct_fragment}]`;
          } else {
            positive_atom = compile_character_set_union([
              positive_atom,
              `[${additions}]`,
            ]);
          }
        }
      }

      const atom = negated
        ? is_direct_class
          ? `[^${direct_fragment}]`
          : `(?:(?!${positive_atom})${ANY_CODE_POINT})`
        : positive_atom;
      return {
        atom,
        end: i + 1,
        negated,
        contains_complex_set,
        contains_nested_negated_complex_set,
      };
    }

    if (regex.startsWith("&&", i)) {
      if (operand.tail === null) {
        throw new SyntaxError(
          `Malformed character-class intersection with an empty operand at index ${i}`,
        );
      }
      operand = create_character_class_operand();
      operands.push(operand);
      i += 2;
      continue;
    }

    if (char === "[") {
      const suffix = regex.slice(i);
      if (EMPTY_NEGATED_POSIX_BRACKET_RE.test(suffix)) {
        throw new SyntaxError(
          `Malformed empty negated POSIX character class at index ${i}`,
        );
      }
      const posix = POSIX_BRACKET_RE.exec(suffix);
      if (posix) {
        const [, posix_negated, name] = posix;
        const fragment = POSIX_CLASS_FRAGMENTS.get(name);
        if (fragment === undefined) {
          throw new SyntaxError(
            `Unsupported POSIX character class "${name}" at index ${i}`,
          );
        }
        if (
          ascii_fold &&
          posix_negated &&
          (name === "lower" || name === "upper")
        ) {
          throw new SyntaxError(
            `Unsupported negated POSIX ${name} class inside an inline case-insensitive group`,
          );
        }

        if (posix_negated) {
          add_character_class_atom(operand, `[^${fragment}]`, i);
        } else {
          append_character_class_fragment(operand, fragment, true, i);
        }
        i += posix[0].length;
        continue;
      }

      if (UNSUPPORTED_POSIX_BRACKET_RE.test(suffix)) {
        throw new SyntaxError(
          `Unsupported POSIX collating or equivalence bracket expression at index ${i}`,
        );
      }

      const nested = parse_character_class(
        regex,
        i,
        ascii_fold,
        false,
        nesting_depth + 1,
      );
      add_character_class_atom(
        operand,
        nested.atom,
        i,
        nested.contains_complex_set,
      );
      contains_nested_negated_complex_set ||=
        nested.contains_nested_negated_complex_set ||
        (nested.negated && nested.contains_complex_set);
      i = nested.end;
      continue;
    }

    if (char === "-") {
      const is_terminal_literal =
        regex[i + 1] === "]" || regex.startsWith("&&", i + 1);
      if (operand.tail === "set" && !is_terminal_literal) {
        throw_character_class_range_error(i);
      }

      if (
        operand.tail === null ||
        operand.tail === "range" ||
        operand.tail === "complete_range" ||
        is_terminal_literal
      ) {
        append_character_class_fragment(operand, "\\-");
      } else {
        operand.fragment += "-";
        operand.tail = "range";
      }
      ++i;
      continue;
    }

    append_character_class_fragment(
      operand,
      char === "^" && operand.fragment.length === 0 ? "\\^" : char,
    );
    i += char.length;
  }

  throw new SyntaxError(
    `${operands.length > 1 ? "Unterminated character-class intersection" : "Unterminated character class"} at index ${start}`,
  );
};

const rewrite_oniguruma_to_js = (regex: string): string => {
  let out = "";
  let atom_start = -1; // index in `out` of the last complete atom, or -1
  let last_was_quantifier = false;
  let ascii_fold = false;
  const group_states: Array<[number, boolean]> = [];

  const emit_atom = (text: string) => {
    atom_start = out.length;
    out += text;
    last_was_quantifier = false;
  };

  for (let i = 0; i < regex.length; ) {
    const char = character_at(regex, i);

    if (char === "\\") {
      const braced = BRACED_ESCAPE_RE.exec(regex.slice(i));
      if (braced) {
        const [text, kind, body] = braced;
        let replacement = text;
        if (kind === "x") {
          // Oniguruma writes braced code points as \x{...}; JavaScript uses \u{...}.
          const code_point_escape = `\\u{${body}}`;
          replacement = ascii_fold
            ? (get_ascii_folded_hex_atom(body) ?? code_point_escape)
            : code_point_escape;
        } else if (body === "Word") {
          // Oniguruma's \p{Word} property is its word-character class.
          replacement =
            kind === "p" ? UNICODE_WORD_CLASS : UNICODE_NON_WORD_CLASS;
        }
        emit_atom(replacement);
        i += text.length;
        continue;
      }

      const fixed_width = FIXED_WIDTH_ESCAPE_RE.exec(regex.slice(i));
      if (fixed_width) {
        const text = fixed_width[0];
        const replacement =
          ascii_fold && text[1] !== "c"
            ? (get_ascii_folded_hex_atom(text.slice(2)) ?? text)
            : text;
        emit_atom(replacement);
        i += text.length;
        continue;
      }

      if (i + 1 >= regex.length) {
        // Trailing lone backslash: pass through (fails loudly at compile time).
        out += char;
        break;
      }

      const next = character_at(regex, i + 1);
      i += 1 + next.length;

      if (next === "G") {
        // \G (continuation anchor) has no JavaScript equivalent. Hub patterns use it as a
        // match-chaining optimization; dropping it is a documented approximation.
        continue;
      }

      const raw_whitespace = RAW_WHITESPACE_ESCAPES.get(next);
      if (raw_whitespace !== undefined) {
        // An escaped literal whitespace character (valid in Oniguruma, invalid with 'u').
        emit_atom(raw_whitespace);
        continue;
      }

      const rewrite = ESCAPE_REWRITES.get(next);
      let replacement: string;
      if (rewrite !== undefined) {
        replacement = rewrite;
      } else if (/[A-Za-z0-9]/.test(next)) {
        // Real escape classes, backreferences, \xNN, \uNNNN, \cX, etc.
        replacement = `\\${next}`;
      } else if (JS_SYNTAX_CHARS.includes(next)) {
        replacement = `\\${next}`;
      } else {
        // Oniguruma identity escape of punctuation (e.g. \# or \"): drop the backslash.
        replacement = next;
      }
      emit_atom(replacement);
      continue;
    }

    switch (char) {
      case "[": {
        const parsed = parse_character_class(regex, i, ascii_fold);
        emit_atom(parsed.atom);
        i = parsed.end;
        continue;
      }
      case "]":
        // A stray "]" is a literal in Oniguruma but a syntax error with the 'u' flag.
        emit_atom("\\]");
        ++i;
        continue;
      case ".":
        // Oniguruma's . excludes only \n; JavaScript's also excludes \r, U+2028, and U+2029.
        emit_atom("[^\\n]");
        ++i;
        continue;
      case "^":
        emit_atom(LINE_START_ANCHOR);
        ++i;
        continue;
      case "$":
        emit_atom(LINE_END_ANCHOR);
        ++i;
        continue;
      case "(": {
        const inline_case_insensitive = regex.startsWith("(?i:", i);
        const source_prefix = inline_case_insensitive
          ? "(?i:"
          : (GROUP_PREFIX_RE.exec(regex.slice(i))?.[0] ?? "(");
        const output_prefix = inline_case_insensitive
          ? "(?:"
          : source_prefix === "(?>"
            ? "(?:"
            : source_prefix;

        group_states.push([out.length, ascii_fold]);
        if (inline_case_insensitive) ascii_fold = true;
        // JavaScript has no atomic groups; (?>...) keeps the group but allows backtracking.
        out += output_prefix;
        last_was_quantifier = false;
        i += source_prefix.length;
        continue;
      }
      case ")":
        out += char;
        [atom_start, ascii_fold] = group_states.pop() ?? [-1, false];
        last_was_quantifier = false;
        ++i;
        continue;
      case "|":
        out += char;
        atom_start = -1;
        last_was_quantifier = false;
        ++i;
        continue;
      case "{": {
        const quant = QUANTIFIER_BRACE_RE.exec(regex.slice(i));
        if (!quant || atom_start < 0) {
          // Not a quantifier (or nothing to quantify): a literal "{" in Oniguruma.
          emit_atom("\\{");
          ++i;
          continue;
        }
        const body = quant[1].startsWith(",") ? `0${quant[1]}` : quant[1];
        i += quant[0].length;
        const following = regex[i];
        if (following === "+" || following === "*") {
          // Oniguruma parses X{n}+ as the stacked quantifier (?:X{n})+, not as possessive.
          out = `${out.slice(0, atom_start)}(?:${out.slice(atom_start)}{${body}})${following}`;
          ++i;
        } else {
          out += `{${body}}`;
        }
        last_was_quantifier = true;
        continue;
      }
      case "}":
        // A stray "}" is a literal in Oniguruma but a syntax error with the 'u' flag.
        emit_atom("\\}");
        ++i;
        continue;
      case "+":
        if (last_was_quantifier) {
          // JavaScript has no possessive quantifier; this is a documented approximation.
          ++i;
          continue;
        }
        out += char;
        last_was_quantifier = true;
        ++i;
        continue;
      case "*":
      case "?":
        out += char;
        last_was_quantifier = true;
        ++i;
        continue;
      default:
        emit_atom(
          ascii_fold && is_ascii_letter(char)
            ? `[${char.toLowerCase()}${char.toUpperCase()}]`
            : char,
        );
        i += char.length;
        continue;
    }
  }

  return out;
};

export const escape_reg_exp = (string: string): string =>
  string.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); // $& means the whole matched string

/**
 * Created on first use, so that tokenizers without byte fallback also work in
 * runtimes that have no `TextEncoder` (e.g., older React Native/Hermes).
 */
let text_encoder: TextEncoder | undefined;

function get_text_encoder(): TextEncoder {
  text_encoder ??= new TextEncoder();
  return text_encoder;
}

/** The byte token for each byte value, e.g. `<0xE2>` for `0xE2`. */
export const BYTE_TOKENS: readonly string[] = Array.from(
  { length: 256 },
  (_, i) => `<0x${i.toString(16).toUpperCase().padStart(2, "0")}>`,
);

/** Capture the byte tokens present in the original model vocabulary. */
export const model_byte_vocab = (
  vocab: Pick<ReadonlyMap<string, number>, "has">,
) => new Set(BYTE_TOKENS.filter((token) => vocab.has(token)));

/**
 * Converts a piece of text into its UTF-8 byte tokens (e.g., `<0xE2>`), as
 * used by the byte-fallback mechanism of BPE and Unigram models.
 *
 * Byte fallback only applies if every byte token is in the vocabulary, otherwise
 * the caller falls back to the unknown token. For more information, see
 * https://github.com/huggingface/transformers/issues/28096.
 *
 * @param text The text that is not covered by the vocabulary.
 * @param vocab The vocabulary to check for byte tokens.
 * @param encoder The encoder to use for byte fallback.
 * @returns The byte tokens, or `null` if any of them is missing from the vocabulary.
 */
export const byte_fallback_tokens = (
  text: string,
  vocab: Pick<ReadonlySet<string>, "has">,
  encoder = get_text_encoder(),
): string[] | null => {
  const bytes = encoder.encode(text);
  const byte_tokens: string[] = new Array(bytes.length);
  for (let i = 0; i < bytes.length; ++i) {
    const token = BYTE_TOKENS[bytes[i]];
    if (!vocab.has(token)) {
      return null;
    }
    byte_tokens[i] = token;
  }
  return byte_tokens;
};

export const is_chinese_char = (cp: number): boolean =>
  (cp >= 0x4e00 && cp <= 0x9fff) ||
  (cp >= 0x3400 && cp <= 0x4dbf) ||
  (cp >= 0x20000 && cp <= 0x2a6df) ||
  (cp >= 0x2a700 && cp <= 0x2b73f) ||
  (cp >= 0x2b740 && cp <= 0x2b81f) ||
  (cp >= 0x2b820 && cp <= 0x2ceaf) ||
  (cp >= 0xf900 && cp <= 0xfaff) ||
  (cp >= 0x2f800 && cp <= 0x2fa1f);

/**
 * Check if a value is an integer.
 * @param {*} x The value to check.
 * @returns {boolean} True if the value is a string, false otherwise.
 */

export const is_integral_number = (x: number | bigint): boolean =>
  Number.isInteger(x) || typeof x === "bigint";

/**
 * Calculate the length of a string, taking multi-byte characters into account.
 * This mimics the behavior of Python's `len` function.
 */
export const len = (s: string): number => {
  let length = 0;
  for (const c of s) ++length;
  return length;
};

/**
 * Lowercases a string and removes its accents, like the Python `XLMTokenizer`.
 * The text is decomposed (NFD) first, so precomposed letters like "é" lose
 * their accent too, and only nonspacing marks (`Mn`) are removed.
 */
export const lowercase_and_remove_accents = (text: string): string =>
  text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Mn}/gu, "");

/**
 * Lowercases a string one character at a time, like Rust `tokenizers`.
 * `String.prototype.toLowerCase` applies the Final_Sigma rule and turns a
 * word-final "Σ" into "ς"; Rust `tokenizers` always gives "σ". Mapping "Σ"
 * to "σ" first removes that one context-dependent case.
 */
export const lowercase = (text: string): string =>
  text.replaceAll("Σ", "σ").toLowerCase();

export const object_to_map = (obj: Object): Map<string, any> =>
  new Map(Object.entries(obj));

/**
 * Helper function to split a string on a regex, but keep the delimiters.
 * This is required, because the JavaScript `.split()` method does not keep the delimiters,
 * and wrapping in a capturing group causes issues with existing capturing groups (due to nesting).
 * @param text The text to split.
 * @param regex The regex to split on.
 * @returns The split string.
 */
export const regex_split = (text: string, regex: RegExp): string[] => {
  const result: string[] = [];
  let prev = 0;
  for (const match of text.matchAll(regex)) {
    const full_match = match[0];
    if (prev < match.index!) {
      result.push(text.slice(prev, match.index));
    }
    if (full_match.length > 0) {
      result.push(full_match);
    }
    prev = match.index! + full_match.length;
  }
  if (prev < text.length) {
    result.push(text.slice(prev));
  }
  return result;
};

export type SplitDelimiterBehavior =
  | "Removed"
  | "Isolated"
  | "MergedWithPrevious"
  | "MergedWithNext"
  | "Contiguous";

/**
 * Cuts `text` into the pieces matched by `regex` and the pieces between them.
 * Each piece is paired with whether it is a match. Empty matches are kept, except one right where
 * the previous match ended, which Oniguruma does not report but JavaScript does.
 */
export const regex_pieces = (
  text: string,
  regex: RegExp,
): Array<[string, boolean]> => {
  const pieces: Array<[string, boolean]> = [];
  let prev = 0;
  for (const match of text.matchAll(regex)) {
    if (match[0].length === 0 && pieces.length > 0 && match.index === prev) {
      continue;
    }
    if (prev < match.index!) {
      pieces.push([text.slice(prev, match.index), false]);
    }
    pieces.push([match[0], true]);
    prev = match.index! + match[0].length;
  }
  if (prev < text.length) {
    pieces.push([text.slice(prev), false]);
  }
  return pieces;
};

/**
 * Joins pieces of text according to a split behavior, as in Rust `tokenizers`
 * (`NormalizedString::split`). A piece marked `true` is a delimiter.
 * @param pieces The pieces of text, in order, each paired with whether it is a delimiter.
 * @param behavior What to do with the delimiters.
 * @param invert Whether to treat the other pieces as the delimiters instead.
 * @returns The non-empty pieces after merging.
 */
export const split_with_behavior = (
  pieces: Array<[string, boolean]>,
  behavior: SplitDelimiterBehavior,
  invert = false,
): string[] => {
  const marked = invert
    ? pieces.map(([piece, is_match]): [string, boolean] => [piece, !is_match])
    : pieces;
  let result: string[];
  switch (behavior) {
    case "Removed":
      result = marked
        .filter(([, is_match]) => !is_match)
        .map(([piece]) => piece);
      break;
    case "Isolated":
      result = marked.map(([piece]) => piece);
      break;
    case "Contiguous":
    case "MergedWithPrevious": {
      // Contiguous joins runs of delimiters; MergedWithPrevious appends a delimiter to the piece
      // before it, unless that piece is a delimiter too
      result = [];
      let previous_match = false;
      for (const [piece, is_match] of marked) {
        const merge =
          behavior === "Contiguous"
            ? is_match === previous_match
            : is_match && !previous_match;
        if (merge && result.length > 0) {
          result[result.length - 1] += piece;
        } else {
          result.push(piece);
        }
        previous_match = is_match;
      }
      break;
    }
    case "MergedWithNext": {
      // Prepends a delimiter to the piece after it, unless that piece is a delimiter too
      result = [];
      let previous_match = false;
      for (let i = marked.length - 1; i >= 0; --i) {
        const [piece, is_match] = marked[i];
        if (is_match && !previous_match && result.length > 0) {
          result[result.length - 1] = piece + result[result.length - 1];
        } else {
          result.push(piece);
        }
        previous_match = is_match;
      }
      result.reverse();
      break;
    }
    default:
      throw new Error(`Unknown split behavior: ${behavior}`);
  }
  return result.filter((piece) => piece.length > 0);
};

export const remove_accents = (text: string): string =>
  text.replace(/\p{M}/gu, "");

export const validate_object = (
  obj: Object,
  name: string,
  required_keys: string[] = [],
): string => {
  if (!obj || Array.isArray(obj) || typeof obj !== "object") {
    return `${name} must be a valid object`;
  }

  for (const key of required_keys) {
    if (!(key in obj)) {
      return `${name} must contain a "${key}" property`;
    }
  }

  return null;
};

/**
 * Split a string on Unicode whitespace (the White_Space property, as in Rust's `char::is_whitespace`).
 * JS `\s` differs: it also matches U+FEFF and misses U+0085.
 * @param {string} text The text to split.
 * @returns {string[]} The split string.
 */
export const whitespace_split = (text: string): Array<string> =>
  text.match(/\P{White_Space}+/gu) || [];

// Legacy Transformers cleanup follows Python str.split() and str.strip().
// Python includes four control separators in addition to Unicode White_Space.
export function collapse_python_whitespace(text: string): string {
  return text.match(/[^\p{White_Space}\u001c-\u001f]+/gu)?.join(" ") ?? "";
}

export const PYTHON_WHITESPACE = /[\p{White_Space}\u001c-\u001f]/u;

/** Bounds of the retained text. A stream needs the trailing run for its next step. */
export function python_strip_bounds(
  text: string,
  strip_left = true,
): [number, number] {
  let start = 0;
  let end = text.length;
  if (strip_left) {
    while (start < end && PYTHON_WHITESPACE.test(text[start])) ++start;
  }
  while (end > start && PYTHON_WHITESPACE.test(text[end - 1])) --end;
  return [start, end];
}
