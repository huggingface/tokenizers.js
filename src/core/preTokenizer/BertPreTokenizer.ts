import PreTokenizer from "../PreTokenizer";
import { PUNCTUATION_REGEX } from "@static/constants";

/**
 * A PreTokenizer that splits text into wordpieces using a basic tokenization scheme
 * similar to that used in the original implementation of BERT.
 */
class BertPreTokenizer extends PreTokenizer {
  pattern: RegExp;

  /**
   * A PreTokenizer that splits text into wordpieces using a basic tokenization scheme
   * similar to that used in the original implementation of BERT.
   */
  constructor() {
    super();
    // Rust removes Unicode whitespace and isolates each ASCII or Unicode punctuation mark.
    this.pattern = new RegExp(
      `[^\\p{White_Space}${PUNCTUATION_REGEX}]+|[${PUNCTUATION_REGEX}]`,
      "gu",
    );
  }

  /**
   * Tokenizes a single text using the BERT pre-tokenization scheme.
   *
   * @param text The text to tokenize.
   * @param options Additional options for the pre-tokenization logic.
   * @returns An array of tokens.
   */
  pre_tokenize_text(text: string, options?: any): string[] {
    // The pattern already skips whitespace. trim() would also drop U+FEFF.
    return text.match(this.pattern) || [];
  }
}

export default BertPreTokenizer;
