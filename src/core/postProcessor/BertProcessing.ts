import {
  BuiltinPostProcessor,
  resolve_pair,
  transform,
  type Processed,
  type ProcessingOptions,
} from "../PostProcessor";

import type { TokenizerConfigPostProcessorBert } from "@static/tokenizer";

/** @internal */
export function process_bert_tokens<T>(
  input: Processed<T>,
  options: ProcessingOptions<T>,
  cls: [string, number],
  sep: [string, number],
  double_separator: boolean,
): Processed<T> {
  const { tokens } = input;
  const tokens_pair = resolve_pair(input, options);
  let output = tokens;
  let first_length = tokens.length;
  if (options.add_special_tokens) {
    const start = [options.special(...cls)];
    const end = options.special(...sep);
    first_length += 2; // CLS and the first SEP belong to sequence A.
    if (tokens_pair) {
      const between = double_separator ? [end, end] : end;
      output = start.concat(tokens, between, tokens_pair, end);
    } else {
      output = start.concat(tokens, end);
    }
  } else if (tokens_pair) {
    output = tokens.concat(tokens_pair);
  }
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
