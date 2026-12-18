import {
  BuiltinPostProcessor,
  template,
  type TemplateWriter,
} from "../PostProcessor";

import type { TokenizerConfigPostProcessorTemplateProcessing } from "@static/tokenizer";

/** Apply the selected template without changing the input tokens. */
class TemplateProcessing extends BuiltinPostProcessor {
  declare config: TokenizerConfigPostProcessorTemplateProcessing;

  /** @internal */
  [template](output: TemplateWriter): void {
    const { single, pair, special_tokens } = this.config;
    for (const item of output.pair ? pair : single) {
      if ("SpecialToken" in item) {
        if (!output.special) continue;
        // Explicit IDs, including 0, take precedence over added-token aliases.
        const { id, type_id = 0 } = item.SpecialToken;
        const definition = special_tokens?.[id] ?? item.SpecialToken;
        const pieces = definition.tokens ?? [id];
        for (let i = 0; i < pieces.length; ++i) {
          output.special(type_id, pieces[i], definition.ids?.[i]);
        }
      } else if ("Sequence" in item) {
        const { id, type_id = 0 } = item.Sequence;
        if (id === "A" || id === "B") output.sequence(id, type_id);
      }
    }
  }
}

export default TemplateProcessing;
