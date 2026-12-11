import Decoder from "../Decoder";
import { clean_up_tokenization } from "@utils/core";
import { TokenizerConfigDecoderWordPiece } from "@static/tokenizer";

/**
 * A decoder that decodes a list of WordPiece tokens into a single string.
 */
class WordPiece extends Decoder {
  declare config: TokenizerConfigDecoderWordPiece;
  cleanup?: boolean;

  /**
   * Creates a new instance of WordPieceDecoder.
   * @param config The configuration object.
   */
  constructor(config: TokenizerConfigDecoderWordPiece) {
    super(config);
    this.cleanup = config.cleanup;
  }

  decode_token(token: string, is_first: boolean): string {
    if (!is_first) {
      const prefix = this.config.prefix;
      token =
        prefix && token.startsWith(prefix)
          ? token.slice(prefix.length)
          : " " + token;
    }
    return this.cleanup ? clean_up_tokenization(token) : token;
  }

  decode_chain(tokens: string[]): string[] {
    return tokens.map((token, i) => this.decode_token(token, i === 0));
  }
}

export default WordPiece;
