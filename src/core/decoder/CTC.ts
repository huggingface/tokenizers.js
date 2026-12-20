import Decoder from "../Decoder";
import { clean_up_wordpiece } from "../../utils/core";
import type { TokenizerConfigDecoderCTC } from "../../static/tokenizer";

/** Connectionist Temporal Classification decoder. */
class CTC extends Decoder {
  pad_token: string;
  word_delimiter_token: string;
  cleanup?: boolean;

  constructor(config: TokenizerConfigDecoderCTC) {
    super(config);

    // Match Rust's CTC::default() for omitted options.
    this.pad_token = config.pad_token ?? "<pad>";
    this.word_delimiter_token = config.word_delimiter_token ?? "|";
    this.cleanup = config.cleanup ?? true;
  }

  convert_tokens_to_string(tokens: string[]): string {
    return decode_ctc(this, tokens).join("");
  }

  decode_chain(tokens: string[]): string[] {
    const convert = this.convert_tokens_to_string;
    return convert === builtin_converter
      ? decode_ctc(this, tokens)
      : [Reflect.apply(convert, this, [tokens])];
  }
}

// Capture once so a custom converter on the prototype also receives the call.
const builtin_converter = CTC.prototype.convert_tokens_to_string;

function decode_ctc(decoder: CTC, tokens: string[]): string[] {
  const { pad_token, word_delimiter_token, cleanup } = decoder;
  // Rust's empty string pattern matches between Unicode scalars. JS's string
  // pattern would also insert a space between the halves of a surrogate pair.
  const delimiter =
    word_delimiter_token === "" ? /(?:)/gu : word_delimiter_token;
  const result: string[] = [];
  for (let i = 0; i < tokens.length; ++i) {
    // Collapse repeats before removing blanks, so a blank separates equal tokens.
    if (i > 0 && tokens[i] === tokens[i - 1]) continue;
    let token = tokens[i].replaceAll(pad_token, "");
    if (cleanup) token = clean_up_wordpiece(token).replaceAll(delimiter, " ");
    if (token) result.push(token);
  }
  return result;
}

export default CTC;
