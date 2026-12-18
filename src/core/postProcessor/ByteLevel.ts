import { BuiltinPostProcessor, type Processed } from "../PostProcessor";

/** Leave both sequences and any metadata from earlier processors intact. */
class ByteLevel extends BuiltinPostProcessor {
  /** @internal */
  process_encoding<T>(input: Processed<T>): Processed<T> {
    return input;
  }
}

export default ByteLevel;
