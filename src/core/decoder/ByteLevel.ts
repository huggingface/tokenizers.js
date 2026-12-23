import Decoder from "../Decoder";
import { UNICODE_TO_BYTES } from "../../static/constants";

import type { TokenizerConfigDecoderByteLevel } from "../../static/tokenizer";

// Every character of the byte alphabet has a code point below 512.
const BYTE_LOOKUP = new Uint8Array(512);
for (const [char, byte] of Object.entries(UNICODE_TO_BYTES)) {
  BYTE_LOOKUP[char.charCodeAt(0)] = Number(byte);
}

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

function to_bytes(decoder: ByteLevel, text: string) {
  // Keep supporting decoders that replace the public mapping.
  if (decoder.byte_decoder !== UNICODE_TO_BYTES) {
    return Uint8Array.from(text, (c) => decoder.byte_decoder[c]);
  }
  const bytes = new Uint8Array(text.length);
  let length = 0;
  for (let i = 0; i < text.length; ++i) {
    const code_point = text.codePointAt(i);
    if (code_point > 0xffff) ++i;
    // One byte per code point. Those outside the alphabet become 0.
    bytes[length++] = BYTE_LOOKUP[code_point];
  }
  return bytes.subarray(0, length);
}

function decode_byte_runs(
  decoder: ByteLevel,
  tokens: string[],
  stream?: (tokens: string[], final: boolean) => string,
  final = true,
): string[] {
  const sub_texts: string[] = [];
  let run: string[] = [];
  const flush = (end: boolean) => {
    if (stream) sub_texts.push(stream(run, end));
    else if (run.length) sub_texts.push(decoder.convert_tokens_to_string(run));
    run = [];
  };
  // Added tokens are literal Unicode: finish the byte run on their left
  // (even if its last bytes arrived on a previous push).
  for (const token of tokens) {
    if (decoder.added_tokens.some((x) => x.content === token)) {
      flush(true);
      sub_texts.push(token);
    } else {
      run.push(token);
    }
  }
  flush(final);
  return sub_texts;
}

export function create_byte_level_stream(decoder: ByteLevel) {
  if (
    decoder.convert_tokens_to_string !==
      ByteLevel.prototype.convert_tokens_to_string ||
    Object.getPrototypeOf(decoder.text_decoder) !== TextDecoder.prototype ||
    decoder.text_decoder.decode !== TextDecoder.prototype.decode
  )
    return null;

  const utf8 = new TextDecoder(
    decoder.text_decoder.encoding,
    decoder.text_decoder,
  );
  let surrogate = "";
  const convert = (tokens: string[], final: boolean) => {
    let text = surrogate + tokens.join("");
    // The byte alphabet is indexed by Unicode code point, not code unit.
    surrogate = !final && /[\uD800-\uDBFF]$/.test(text) ? text.slice(-1) : "";
    if (surrogate) text = text.slice(0, -1);
    return utf8.decode(to_bytes(decoder, text), { stream: !final });
  };
  return (tokens: string[], final: boolean) =>
    decode_byte_runs(decoder, tokens, convert, final).join("");
}
