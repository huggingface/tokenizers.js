import Decoder from "../Decoder";
import { UNICODE_TO_BYTES } from "../../static/constants";

import type AddedToken from "../AddedToken";
import type { TokenizerConfigDecoderByteLevel } from "../../static/tokenizer";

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
  return Uint8Array.from(text, (c) => decoder.byte_decoder[c]);
}

// The content of each added token, in order and as a set.
const added_token_indexes = new WeakMap<
  AddedToken[],
  { contents: string[]; lookup: Set<string> }
>();

/**
 * Get the contents of `added_tokens` as a set. The array is public and can be
 * edited in place, so only reuse a set if the length and, when requested, every
 * content still match.
 */
function get_added_token_lookup(
  added_tokens: AddedToken[],
  compare_contents: boolean,
): Set<string> {
  let index = added_token_indexes.get(added_tokens);
  if (
    index?.contents.length !== added_tokens.length ||
    (compare_contents &&
      index.contents.some((content, i) => content !== added_tokens[i]?.content))
  ) {
    const contents = Array.from(added_tokens, (x) => x?.content);
    index = { contents, lookup: new Set(contents) };
    added_token_indexes.set(added_tokens, index);
  }
  return index.lookup;
}

function decode_byte_runs(
  decoder: ByteLevel,
  tokens: string[],
  stream?: (tokens: string[], final: boolean) => string,
  final = true,
): string[] {
  // Comparing every content on each step of a stream would be as slow as
  // searching the list for each token.
  const added_tokens = get_added_token_lookup(decoder.added_tokens, !stream);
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
    if (added_tokens.has(token)) {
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

  // Compare every content once here, as later steps only notice a new array or
  // length.
  get_added_token_lookup(decoder.added_tokens, true);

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
