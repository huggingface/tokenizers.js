import Decoder from "../Decoder";
import { decode_metaspace_token } from "./positional_transforms";
import type { TokenizerConfigDecoderMetaspace } from "../../static/tokenizer";

/**
 * MetaspaceDecoder class extends the Decoder class and decodes Metaspace tokenization.
 */
class Metaspace extends Decoder {
  declare config: TokenizerConfigDecoderMetaspace;
  replacement: string;

  /**
   * Constructs a new MetaspaceDecoder object.
   * @param config The configuration object for the MetaspaceDecoder.
   */
  constructor(config: TokenizerConfigDecoderMetaspace) {
    super(config);

    this.replacement = config.replacement ?? "▁";
  }

  decode_chain(tokens: string[]): string[] {
    return tokens.map((token, i) =>
      decode_metaspace_token(this, token, i === 0),
    );
  }
}

export default Metaspace;
