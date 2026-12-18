import { BuiltinPostProcessor } from "../PostProcessor";

/** Leave both sequences and any metadata from earlier processors intact. */
class ByteLevel extends BuiltinPostProcessor {}

export default ByteLevel;
