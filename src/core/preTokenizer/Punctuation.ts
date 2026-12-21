import PreTokenizer from "../PreTokenizer";
import { PUNCTUATION_REGEX } from "../../static/constants";

import type {
  SplitDelimiterBehavior,
  TokenizerConfigPreTokenizerPunctuation,
} from "../../static/tokenizer";

// A delimiter is exactly one character, so we can match the final pieces directly.
function punctuation_pattern(behavior?: SplitDelimiterBehavior): string {
  const mark = `[${PUNCTUATION_REGEX}]`;
  const run = `[^${PUNCTUATION_REGEX}]+`;
  switch (behavior) {
    case "Removed":
      return run;
    case "MergedWithPrevious":
      return `${run}${mark}?|${mark}`;
    case "MergedWithNext":
      return `${mark}?${run}|${mark}`;
    case "Contiguous":
      return `${run}|${mark}+`;
    default: // Isolated
      return `${run}|${mark}`;
  }
}

/**
 * Splits text based on punctuation.
 */
class Punctuation extends PreTokenizer {
  config: TokenizerConfigPreTokenizerPunctuation;
  pattern: RegExp;

  /**
   * @param config The configuration options for the pre-tokenizer.
   */
  constructor(config: TokenizerConfigPreTokenizerPunctuation) {
    super();
    this.config = config;
    this.pattern = new RegExp(punctuation_pattern(config?.behavior), "gu");
  }

  /**
   * Tokenizes text by splitting it using the given pattern.
   * @param text The text to tokenize.
   * @returns An array of tokens.
   */
  pre_tokenize_text(text: string): string[] {
    return text.match(this.pattern) || [];
  }
}

export default Punctuation;
