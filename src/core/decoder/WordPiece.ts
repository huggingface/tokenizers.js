import Decoder from "../Decoder";
import { decode_wordpiece_token } from "./positional_transforms";
import type { TokenizerConfigDecoderWordPiece } from "../../static/tokenizer";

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
    this.cleanup = config.cleanup ?? true;
  }

  decode_chain(tokens: string[]): string[] {
    return tokens.map((token, i) =>
      decode_wordpiece_token(this, token, i === 0),
    );
  }
}

export default WordPiece;
