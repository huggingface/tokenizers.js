import {
  BuiltinPostProcessor,
  transform,
  type Processed,
  type ProcessingOptions,
} from "../PostProcessor";

import type { TokenizerConfigPostProcessorBert } from "@static/tokenizer";

export function process_bert_tokens<T>(
  { tokens, tokens_pair }: Processed<T>,
  options: ProcessingOptions<T>,
  cls: [string, number],
  sep: [string, number],
  double_separator: boolean,
): Processed<T> {
  const { add_special_tokens } = options;
  const before = add_special_tokens ? [options.special(...cls)] : [];
  const separator = add_special_tokens ? [options.special(...sep)] : [];
  const first_length = before.length + tokens.length + separator.length;
  const output = tokens_pair
    ? before.concat(
        tokens,
        separator,
        double_separator ? separator : [],
        tokens_pair,
        separator,
      )
    : add_special_tokens
      ? before.concat(tokens, separator)
      : tokens;
  const token_type_ids = options.return_token_type_ids
    ? new Array(output.length).fill(0, 0, first_length).fill(1, first_length)
    : undefined;
  return { tokens: output, token_type_ids };
}

/**
 * A post-processor that adds special tokens to the beginning and end of the input.
 */
class BertProcessing extends BuiltinPostProcessor {
  sep: [string, number];
  cls: [string, number];

  /**
   * @param config The configuration for the post-processor.
   * @param config.cls The special tokens to add to the beginning of the input.
   * @param config.sep The special tokens to add to the end of the input.
   */
  constructor(config: TokenizerConfigPostProcessorBert) {
    super(config);
    this.sep = config.sep;
    this.cls = config.cls;
  }

  /** @internal */
  [transform]<T>(
    input: Processed<T>,
    options: ProcessingOptions<T>,
  ): Processed<T> {
    return process_bert_tokens(input, options, this.cls, this.sep, false);
  }
}

export default BertProcessing;
