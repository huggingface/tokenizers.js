import { UNICODE_9_MARKS } from "../../static/constants";
import Normalizer from "../Normalizer";

import type { TokenizerConfigNormalizerStripAccents } from "../../static/tokenizer";

const MARKS = new RegExp(`[${UNICODE_9_MARKS}]`, "gu");

/** Remove combining marks without decomposing precomposed characters. */
class StripAccents extends Normalizer {
  declare config: TokenizerConfigNormalizerStripAccents;

  normalize(text: string): string {
    return text.replace(MARKS, "");
  }
}

export default StripAccents;
