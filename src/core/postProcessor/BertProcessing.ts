import {
  BuiltinPostProcessor,
  template,
  type TemplateWriter,
} from "../PostProcessor";

import type { TokenizerConfigPostProcessorBert } from "../../static/tokenizer";

/** @internal BERT and RoBERTa differ only in how they introduce sequence B. */
export function write_bert_template(
  output: TemplateWriter,
  cls: [string, number],
  sep: [string, number],
  variant: "BertProcessing" | "RobertaProcessing",
): void {
  function special(type_id: number, token: [string, number]) {
    output.special?.(type_id, token[0], output.with_ids ? token[1] : undefined);
  }

  special(0, cls);
  output.sequence("A", 0);
  special(0, sep);
  if (output.pair) {
    const roberta = variant === "RobertaProcessing";
    if (roberta) special(0, sep);
    const type_id = roberta ? 0 : 1;
    output.sequence("B", type_id);
    special(type_id, sep);
  }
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
  [template](output: TemplateWriter): void {
    write_bert_template(output, this.cls, this.sep, "BertProcessing");
  }
}

export default BertProcessing;
