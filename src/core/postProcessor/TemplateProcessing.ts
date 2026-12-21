import {
  BuiltinPostProcessor,
  template,
  type TemplateWriter,
} from "../PostProcessor";

import type { TokenizerConfigPostProcessorTemplateProcessing } from "../../static/tokenizer";

/** Apply the selected template without changing the input tokens. */
class TemplateProcessing extends BuiltinPostProcessor {
  declare config: TokenizerConfigPostProcessorTemplateProcessing;

  /** @internal */
  [template](output: TemplateWriter): void {
    const items = output.pair ? this.config.pair : this.config.single;
    for (const item of items) {
      if ("SpecialToken" in item) {
        if (!output.special) continue;
        // Explicit IDs, including 0, take precedence over added-token aliases.
        const { id, type_id = 0 } = item.SpecialToken;
        const definition =
          this.config.special_tokens?.[id] ?? item.SpecialToken;
        const pieces = definition.tokens ?? [id];
        const ids = output.with_ids ? definition.ids : undefined;
        for (let i = 0; i < pieces.length; ++i) {
          output.special(type_id, pieces[i], ids?.[i]);
        }
      } else if ("Sequence" in item) {
        const { id, type_id = 0 } = item.Sequence;
        if (id === "A" || id === "B") output.sequence(id, type_id);
      }
    }
  }
}

export default TemplateProcessing;
