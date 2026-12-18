import PostProcessor, {
  register_id_aware,
  type PostProcessedOutput,
  type PostProcessorIds,
} from "../PostProcessor";
import { process_bert_tokens } from "./BertProcessing";

import type { TokenizerConfigPostProcessorRoberta } from "@static/tokenizer";

/**
 * A post-processor that adds special tokens to the beginning and end of the input.
 */
class RobertaProcessing extends PostProcessor {
  sep: [string, number];
  cls: [string, number];

  /**
   * @param config The configuration for the post-processor.
   * @param config.cls The special tokens to add to the beginning of the input.
   * @param config.sep The special tokens to add to the end of the input.
   */
  constructor(config: TokenizerConfigPostProcessorRoberta) {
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
    tokens_pair?: string[],
    add_special_tokens: boolean = true,
    context?: PostProcessorIds,
  ): PostProcessedOutput {
    // RoBERTa inserts two separators between the sequences.
    return process_bert_tokens(
      tokens,
      tokens_pair,
      add_special_tokens,
      this.cls,
      this.sep,
      true,
      context,
    );
  }
}

register_id_aware(RobertaProcessing.prototype.post_process);

export default RobertaProcessing;
