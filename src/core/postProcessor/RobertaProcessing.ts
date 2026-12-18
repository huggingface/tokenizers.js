import {
  BuiltinPostProcessor,
  template,
  type TemplateWriter,
} from "../PostProcessor";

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
  [template](output: TemplateWriter): void {
    output.special?.(0, ...this.cls);
    output.sequence("A", 0);
    output.special?.(0, ...this.sep);
    if (output.pair) {
      // RoBERTa separates the pair with two </s> tokens and uses type 0 throughout.
      output.special?.(0, ...this.sep);
      output.sequence("B", 0);
      output.special?.(0, ...this.sep);
    }
  }
}

export default RobertaProcessing;
