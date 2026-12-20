import Decoder from "../Decoder";

import type { TokenizerConfigDecoderByteFallback } from "../../static/tokenizer";

class ByteFallback extends Decoder {
  text_decoder: TextDecoder;

  constructor(config: TokenizerConfigDecoderByteFallback) {
    super(config);

    // Like Rust's `String::from_utf8`: reject invalid UTF-8 and keep a leading BOM.
    this.text_decoder = new TextDecoder("utf-8", {
      fatal: true,
      // eslint-disable-next-line @typescript-eslint/naming-convention
      ignoreBOM: true,
    });
  }

  decode_chain(tokens: string[]): string[] {
    const new_tokens: string[] = [];
    let bytes: number[] = [];
    const flush_bytes = () => {
      if (bytes.length === 0) return;
      try {
        new_tokens.push(this.text_decoder.decode(Uint8Array.from(bytes)));
      } catch {
        // Like Rust, invalid UTF-8 becomes one replacement character per byte token.
        for (let i = 0; i < bytes.length; ++i) {
          new_tokens.push("\uFFFD");
        }
      }
      bytes = [];
    };

    for (const token of tokens) {
      // Rust's u8::from_str_radix also accepts a leading plus, e.g. <0x+F>.
      const byte = /^<0x[+0-9A-Fa-f][0-9A-Fa-f]>$/.test(token)
        ? parseInt(token.slice(3, 5), 16)
        : NaN;
      if (isNaN(byte)) {
        flush_bytes();
        new_tokens.push(token);
      } else {
        bytes.push(byte);
      }
    }
    flush_bytes();

    return new_tokens;
  }
}

export default ByteFallback;
