import Decoder from "../Decoder";
import { UNICODE_TO_BYTES } from "@static/constants";
import { decode_byte_runs, to_bytes } from "./byte_level_runs";

import type { TokenizerConfigDecoderByteLevel } from "@static/tokenizer";

/**
 * Byte-level decoder for tokenization output. Inherits from the `Decoder` class.
 */
class ByteLevel extends Decoder {
  byte_decoder: Record<string, number>;
  text_decoder: TextDecoder;

  /**
   * Create a `ByteLevelDecoder` object.
   */
  constructor(config: TokenizerConfigDecoderByteLevel) {
    super(config);

    this.byte_decoder = UNICODE_TO_BYTES;
    this.text_decoder = new TextDecoder("utf-8", {
      fatal: false,
      // eslint-disable-next-line @typescript-eslint/naming-convention
      ignoreBOM: true,
    });

    this.end_of_word_suffix = null;
  }

  /**
   * Convert an array of tokens to string by decoding each byte.
   * @param tokens Array of tokens to be decoded.
   * @returns The decoded string.
   */
  convert_tokens_to_string(tokens: string[]): string {
    return this.text_decoder.decode(to_bytes(this, tokens.join("")));
  }

  decode_chain(tokens: string[]): string[] {
    return decode_byte_runs(this, tokens);
  }
}

export default ByteLevel;
