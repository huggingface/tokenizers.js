import Decoder from "../Decoder";
import { UNICODE_TO_BYTES } from "@static/constants";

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
    return this.text_decoder.decode(this.to_bytes(tokens.join("")));
  }

  private to_bytes(text: string): Uint8Array<ArrayBuffer> {
    return Uint8Array.from(text, (c) => this.byte_decoder[c]);
  }

  create_stream() {
    const utf8 = new TextDecoder(this.text_decoder.encoding, this.text_decoder);
    let surrogate = "";
    const convert = (tokens: string[], final: boolean) => {
      let text = surrogate + tokens.join("");
      // The byte alphabet is indexed by Unicode code point, not code unit.
      surrogate = !final && /[\uD800-\uDBFF]$/.test(text) ? text.slice(-1) : "";
      if (surrogate) text = text.slice(0, -1);
      return utf8.decode(this.to_bytes(text), { stream: !final });
    };
    return (tokens: string[], final: boolean) =>
      this.decode_chain(tokens, convert, final).join("");
  }

  decode_chain(
    tokens: string[],
    stream?: (tokens: string[], final: boolean) => string,
    final = true,
  ): string[] {
    const sub_texts: string[] = [];
    let run: string[] = [];
    const flush = (end: boolean) => {
      if (stream) sub_texts.push(stream(run, end));
      else if (run.length) sub_texts.push(this.convert_tokens_to_string(run));
      run = [];
    };
    // Added tokens are literal Unicode: finish the byte run on their left
    // (even if its last bytes arrived on a previous push).
    for (const token of tokens) {
      if (this.added_tokens.some((x) => x.content === token)) {
        flush(true);
        sub_texts.push(token);
      } else {
        run.push(token);
      }
    }
    flush(final);
    return sub_texts;
  }
}

export default ByteLevel;
