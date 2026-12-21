import PreTokenizer from "../PreTokenizer";
import { PUNCTUATION_REGEX } from "../../static/constants";

/** Skip Unicode whitespace and isolate each ASCII or Unicode punctuation mark. */
class BertPreTokenizer extends PreTokenizer {
  pattern = new RegExp(
    `[^\\p{White_Space}${PUNCTUATION_REGEX}]+|[${PUNCTUATION_REGEX}]`,
    "gu",
  );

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
