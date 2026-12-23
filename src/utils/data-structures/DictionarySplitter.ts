import type AddedToken from "../../core/AddedToken";

// Rust's char::is_whitespace includes U+0085 and excludes U+FEFF.
const WHITESPACE = /\p{White_Space}/u;

// Rust's Unicode \w, as used by the Whitespace pre-tokenizer.
const WORD_CHAR = /[\p{Alphabetic}\p{M}\p{Nd}\p{Pc}\p{Join_Control}]/u;

function is_word_char(code_point: number | undefined): boolean {
  return (
    code_point !== undefined && WORD_CHAR.test(String.fromCodePoint(code_point))
  );
}

function is_single_word(text: string, start: number, end: number): boolean {
  // A surrogate pair immediately before the match starts two UTF-16 units back.
  const pair = text.codePointAt(start - 2);
  const before =
    pair !== undefined && pair > 0xffff ? pair : text.codePointAt(start - 1);
  return !is_word_char(before) && !is_word_char(text.codePointAt(end));
}

// A normalized spelling can differ from the added token's declared content.
interface Match {
  readonly text: string;
  readonly token: AddedToken;
}

const END = Symbol("end");

interface TrieNode {
  [char: string]: TrieNode;
  [END]?: Match;
}

// The trie is indexed by UTF-16 code unit, so match those rather than code points.
function create_starts_pattern(root: TrieNode): RegExp {
  const units = Object.keys(root).map(
    (unit) => "\\u" + unit.charCodeAt(0).toString(16).padStart(4, "0"),
  );
  return new RegExp(`[${units.join("")}]`, "g");
}

/** Finds the longest added token at each position, scanning left to right. */
class DictionarySplitter {
  private root?: TrieNode;
  /** Matches the first code unit of any spelling. Built on first use. */
  private starts?: RegExp;

  /** Register a spelling and return the token selected for that spelling. */
  add(text: string, token: AddedToken): AddedToken | undefined {
    if (!text) return;
    this.root ??= Object.create(null);
    this.starts = undefined;
    let node = this.root;
    for (let i = 0; i < text.length; ++i) {
      const ch = text[i];
      node[ch] ??= Object.create(null);
      node = node[ch];
    }
    // Normalization can collapse distinct tokens. Keep the lower vocabulary
    // ID and its flags, regardless of registration order.
    const current = node[END]?.token;
    if (token.normalized && current && current.id < token.id) return current;
    node[END] = { text, token };
    return token;
  }

  /** Return unmatched strings and matches with their spelling and token. */
  split(text: string): (string | Match)[] {
    if (!text) return [];
    if (!this.root) return [text];

    const starts = (this.starts ??= create_starts_pattern(this.root));
    const result: (string | Match)[] = [];
    const n = text.length;
    let start = 0;
    let i = 0;

    while (i < n) {
      // Skip text that cannot begin a match.
      starts.lastIndex = i;
      if (!starts.test(text)) break;
      i = starts.lastIndex - 1;

      let node = this.root;
      let match: Match | undefined;
      for (let j = i; j < n; ++j) {
        node = node[text[j]];
        if (!node) break;
        match = node[END] ?? match;
      }

      // Check the original boundaries before stripping. A rejected match
      // may contain a valid match starting at a later position.
      if (
        !match ||
        (match.token.single_word &&
          !is_single_word(text, i, i + match.text.length))
      ) {
        ++i;
        continue;
      }

      // Only unmatched text on the left is available to lstrip.
      let end = i;
      if (match.token.lstrip) {
        while (end > start && WHITESPACE.test(text[end - 1])) --end;
      }
      if (end > start) result.push(text.slice(start, end));
      result.push(match);

      // Whitespace can be a token or start a longer one. Consume it before
      // searching for the next match.
      i += match.text.length;
      if (match.token.rstrip) {
        while (i < n && WHITESPACE.test(text[i])) ++i;
      }
      start = i;
    }
    if (start < n) {
      result.push(text.slice(start));
    }
    return result;
  }
}

export default DictionarySplitter;
