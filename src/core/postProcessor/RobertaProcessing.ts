import {
  BuiltinPostProcessor,
  transform,
  type Processed,
  type ProcessingOptions,
} from "../PostProcessor";
import { process_bert_tokens } from "./BertProcessing";

import type { TokenizerConfigPostProcessorRoberta } from "@static/tokenizer";

/**
 * A post-processor that adds special tokens to the beginning and end of the input.
 */
class RobertaProcessing extends BuiltinPostProcessor {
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

  /** @internal */
  [transform]<T>(
    input: Processed<T>,
    options: ProcessingOptions<T>,
  ): Processed<T> {
    // RoBERTa inserts two separators between the sequences.
    return process_bert_tokens(input, options, this.cls, this.sep, true);
  }
}

export default RobertaProcessing;
