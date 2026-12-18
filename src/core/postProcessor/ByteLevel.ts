import { BuiltinPostProcessor, transform, type Processed } from "../PostProcessor";

/** Leave both sequences and any metadata from earlier processors intact. */
class ByteLevel extends BuiltinPostProcessor {
  /** @internal */
  [transform]<T>(input: Processed<T>): Processed<T> {
    return input;
  }
}

export default ByteLevel;
