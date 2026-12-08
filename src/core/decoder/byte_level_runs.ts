import type ByteLevel from "./ByteLevel";

export function to_bytes(decoder: ByteLevel, text: string) {
  return Uint8Array.from(text, (c) => decoder.byte_decoder[c]);
}

export function decode_byte_runs(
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
