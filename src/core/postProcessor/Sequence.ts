import { BuiltinPostProcessor, stages } from "../PostProcessor";
import create_post_processor from "./create_post_processor";

import type PostProcessor from "../PostProcessor";
import type { TokenizerConfigPostProcessorSequence } from "../../static/tokenizer";

/** Apply each processor to the complete result of the preceding stage. */
class Sequence extends BuiltinPostProcessor {
  processors: PostProcessor[];

  constructor(config: TokenizerConfigPostProcessorSequence) {
    super(config);
    this.processors = (config.processors ?? []).map(
      (x) => create_post_processor(x)!,
    );
  }

  /** @internal */
  [stages](): PostProcessor[] {
    return this.processors;
  }
}

export default Sequence;
