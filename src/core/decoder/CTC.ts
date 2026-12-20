import Decoder from "../Decoder";
import { clean_up_wordpiece } from "@utils/core";
import type { TokenizerConfigDecoderCTC } from "@static/tokenizer";

/**
 * The CTC (Connectionist Temporal Classification) decoder.
 * See https://github.com/huggingface/tokenizers/blob/bb38f390a61883fc2f29d659af696f428d1cda6b/tokenizers/src/decoders/ctc.rs
 */
class CTC extends Decoder {
  pad_token: string;
  word_delimiter_token: string;
  cleanup?: boolean;

  constructor(config: TokenizerConfigDecoderCTC) {
    super(config);

    this.pad_token = config.pad_token ?? "<pad>";
    this.word_delimiter_token = config.word_delimiter_token ?? "|";
    this.cleanup = config.cleanup ?? true;
  }

  convert_tokens_to_string(tokens: string[]): string {
    return decode_ctc(this, tokens).join("");
  }

  decode_chain(tokens: string[]): string[] {
    // Preserve existing custom converters, which return a single string.
    if (
      this.convert_tokens_to_string !== CTC.prototype.convert_tokens_to_string
    ) {
      return [this.convert_tokens_to_string(tokens)];
    }
    return decode_ctc(this, tokens);
  }
}

function decode_ctc(decoder: CTC, tokens: string[]): string[] {
  const result: string[] = [];
  for (let i = 0; i < tokens.length; ++i) {
    // Collapse repeats before removing blanks, so a blank separates equal tokens.
    if (i > 0 && tokens[i] === tokens[i - 1]) continue;
    let token = tokens[i].replaceAll(decoder.pad_token, "");
    if (decoder.cleanup) {
      token = clean_up_wordpiece(token).replaceAll(
        decoder.word_delimiter_token,
        " ",
      );
    }
    if (token) result.push(token);
  }
  return result;
}

export default CTC;
