import PreTokenizer from "../PreTokenizer";

import type { TokenizerConfigPreTokenizerDigits } from "../../static/tokenizer";

/**
 * Splits Unicode numbers into runs or individual characters.
 */
class Digits extends PreTokenizer {
  config: TokenizerConfigPreTokenizerDigits;
  pattern: RegExp;

  /**
   * @param config The configuration options for the pre-tokenizer.
   */
  constructor(config: TokenizerConfigPreTokenizerDigits) {
    super();
    this.config = config;

    // Rust's char::is_numeric matches Unicode categories Nd, Nl and No.
    this.pattern = config.individual_digits
      ? /\P{N}+|\p{N}/gu
      : /\P{N}+|\p{N}+/gu;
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

export default Digits;
