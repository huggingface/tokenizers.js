import PreTokenizer from "../PreTokenizer";
import { create_pattern } from "../../utils/core";
import { register_pattern, scan } from "../../utils/split_scanner";

import type { TokenizerConfigPreTokenizerSplit } from "../../static/tokenizer";

const MERGING_BEHAVIORS = [
  "MergedWithNext",
  "MergedWithPrevious",
  "Contiguous",
];

/**
 * Splits text using a given pattern.
 */
class Split extends PreTokenizer {
  config: TokenizerConfigPreTokenizerSplit;
  pattern: RegExp | null;

  /**
   * @param config The configuration options for the pre-tokenizer.
   */
  constructor(config: TokenizerConfigPreTokenizerSplit) {
    super();
    this.config = config;
    this.pattern = create_pattern(config.pattern ?? {});
    if (config.pattern?.Regex) {
      register_pattern(this.pattern, config.pattern.Regex);
    }
  }

  /**
   * Tokenizes text by splitting it using the given pattern.
   * @param text The text to tokenize.
   * @returns An array of tokens.
   */
  pre_tokenize_text(text: string): string[] {
    if (this.pattern === null) {
      return [];
    }

    const { behavior, invert } = this.config;
    // Keep accepting lowercase "removed" in older JS configs.
    const remove = behavior?.toLowerCase() === "removed";

    // RegExp.source represents an empty pattern as (?:). MMS and Wav2Vec2
    // use it to split into Unicode code points.
    if (this.pattern.source === "(?:)") {
      return remove && invert ? [] : Array.from(text);
    }

    if (remove ? invert : !MERGING_BEHAVIORS.includes(behavior)) {
      // Patterns with a scanner leave no gaps, so all that remains are their matches.
      const tokens = scan(text, this.pattern);
      if (tokens) return tokens;
    }

    if (remove && invert) {
      // GPT and CLIP keep only the matches, which are normally all nonempty.
      const matches: string[] = text.match(this.pattern) ?? [];
      return matches.includes("") ? matches.filter(Boolean) : matches;
    }

    // Work with full matches and their offsets. String.split would also emit
    // any capturing groups in the pattern.
    const matches = text.matchAll(this.pattern);
    const tokens: string[] = [];
    let start = 0;
    let previous_end = 0;

    function cut(end: number) {
      if (end > start) tokens.push(text.slice(start, end));
      start = end;
    }

    if (behavior === "MergedWithNext" || behavior === "MergedWithPrevious") {
      // Inversion swaps matches and gaps, reversing which side we cut on.
      const cut_before = behavior === "MergedWithNext" ? !invert : invert;
      for (const match of matches) {
        const end = match.index + match[0].length;
        // Oniguruma skips an empty match immediately after another match.
        if (end !== previous_end) cut(cut_before ? match.index : end);
        previous_end = end;
      }
    } else if (behavior === "Contiguous") {
      // Each gap ends the previous run and forms a token of its own.
      for (const match of matches) {
        if (match.index > previous_end) {
          cut(previous_end);
          cut(match.index);
        }
        previous_end = match.index + match[0].length;
      }
      cut(previous_end);
    } else {
      // Isolated keeps the full match. Removed keeps only the gaps.
      for (const match of matches) {
        cut(match.index);
        if (!remove && match[0]) tokens.push(match[0]);
        start = match.index + match[0].length;
      }
    }
    cut(text.length);
    return tokens;
  }
}

export default Split;
