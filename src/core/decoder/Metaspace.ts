import Decoder from "../Decoder";
import { TokenizerConfigDecoderMetaspace } from "@static/tokenizer";

/**
 * MetaspaceDecoder class extends the Decoder class and decodes Metaspace tokenization.
 */
class Metaspace extends Decoder {
  replacement: string;

  /**
   * Constructs a new MetaspaceDecoder object.
   * @param config The configuration object for the MetaspaceDecoder.
   */
  constructor(config: TokenizerConfigDecoderMetaspace) {
    super(config);

    this.replacement = config.replacement ?? "▁";
  }

  decode_token(token: string, is_first: boolean): string {
    const normalized = token.replaceAll(this.replacement, " ");
    return is_first && normalized.startsWith(" ")
      ? normalized.slice(1)
      : normalized;
  }

  decode_chain(tokens: string[]): string[] {
    return tokens.map((token, i) => this.decode_token(token, i === 0));
  }
}

export default Metaspace;
