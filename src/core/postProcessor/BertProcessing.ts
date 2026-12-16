import PostProcessor, {
  register_id_aware,
  type PostProcessedOutput,
  type PostProcessorIds,
} from "../PostProcessor";
import { merge_arrays } from "@utils/core";

import type { TokenizerConfigPostProcessorBert } from "@static/tokenizer";

export function process_bert_tokens(
  tokens: string[],
  tokens_pair: string[],
  add_special_tokens: boolean,
  cls: [string, number],
  sep: [string, number],
  double_separator: boolean,
  context?: PostProcessorIds,
): PostProcessedOutput {
  const before = add_special_tokens ? [cls[0]] : [];
  const separator = add_special_tokens ? [sep[0]] : [];
  const between = double_separator ? separator : [];
  const first = add_special_tokens
    ? merge_arrays(before, tokens, separator)
    : tokens;
  const token_type_ids = new Array(first.length).fill(0);
  const output: PostProcessedOutput = { tokens: first, token_type_ids };
  const separator_ids = add_special_tokens ? [sep[1]] : [];
  if (context) {
    output.ids = merge_arrays(
      add_special_tokens ? [cls[1]] : [],
      context.ids,
      separator_ids,
    );
  }
  if (tokens_pair) {
    output.tokens = merge_arrays(first, between, tokens_pair, separator);
    output.token_type_ids = merge_arrays(
      token_type_ids,
      new Array(between.length + tokens_pair.length + separator.length).fill(1),
    );
    if (context) {
      output.ids = merge_arrays(
        output.ids,
        double_separator ? separator_ids : [],
        context.ids_pair,
        separator_ids,
      );
    }
  }
  return output;
}

/**
 * A post-processor that adds special tokens to the beginning and end of the input.
 */
class BertProcessing extends PostProcessor {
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

  /**
   * Adds the special tokens to the beginning and end of the input.
   * @param tokens The input tokens.
   * @param tokens_pair An optional second set of input tokens.
   * @param add_special_tokens Whether to add the special tokens to the beginning and end of the input.
   * @returns The post-processed tokens with the special tokens added to the beginning and end.
   */
  post_process(
    tokens: string[],
    tokens_pair: string[] = null,
    add_special_tokens: boolean = true,
    context?: PostProcessorIds,
  ): PostProcessedOutput {
    return process_bert_tokens(
      tokens,
      tokens_pair,
      add_special_tokens,
      this.cls,
      this.sep,
      false,
      context,
    );
  }
}

register_id_aware(BertProcessing.prototype.post_process);

export default BertProcessing;
