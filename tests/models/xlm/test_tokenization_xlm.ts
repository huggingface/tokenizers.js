import { BASE_TEST_STRINGS, BERT_TEST_STRINGS, XLM_TEST_STRINGS } from "../../static/constants";

export default {
  "Xenova/xlm-clm-ende-1024": {
    SIMPLE: {
      text: BASE_TEST_STRINGS.SIMPLE,
      tokens: ["how</w>", "are</w>", "you</w>", "doing</w>", "?</w>"],
      ids: [0, 293, 70, 119, 1216, 95, 1],
      decoded: "<s>how are you doing? </s>",
    },
    BASIC: {
      text: BASE_TEST_STRINGS.BASIC,
      tokens: ["unwanted</w>", ",</w>", "running</w>"],
      ids: [0, 34090, 14, 1806, 1],
      decoded: "<s>unwanted, running </s>",
    },
    SIMPLE_WITH_ACCENTS: {
      text: BERT_TEST_STRINGS.SIMPLE_WITH_ACCENTS,
      tokens: ["h", "ello</w>"],
      ids: [0, 395, 8853, 1],
      decoded: "<s>hello </s>",
    },
    MIXED_CASE_WITH_ACCENTS: {
      text: BERT_TEST_STRINGS.MIXED_CASE_WITH_ACCENTS,
      tokens: ["hall", "o</w>", "!</w>", "how</w>", "are</w>", "you</w>", "?</w>"],
      ids: [0, 14208, 258, 249, 293, 70, 119, 95, 1],
      decoded: "<s>hallo! how are you? </s>",
    },
    GREEK_FINAL_SIGMA: {
      text: BERT_TEST_STRINGS.GREEK_FINAL_SIGMA,
      tokens: ["\u03bf", "\u03b4", "\u03bf", "\u03c2</w>", "\u03bf", "\u03b4", "\u03bf", "\u03c2</w>"],
      ids: [0, 60153, 60434, 60153, 60334, 60153, 60434, 60153, 60334, 1],
      decoded: "<s>\u03bf\u03b4\u03bf\u03c2 \u03bf\u03b4\u03bf\u03c2 </s>",
    },
    UPPERCASE_WITH_ACCENTS: {
      text: XLM_TEST_STRINGS.UPPERCASE_WITH_ACCENTS,
      tokens: ["cafe</w>", "u", "ber</w>", "ang", "strom</w>"],
      ids: [0, 24459, 555, 939, 2515, 11014, 1],
      decoded: "<s>cafe uber angstrom </s>",
    },
    SPACING_MARKS: {
      text: XLM_TEST_STRINGS.SPACING_MARKS,
      tokens: ["\u0939", "\u093f", "\u0926", "\u0940</w>"],
      ids: [0, 63089, 63091, 63081, 63092, 1],
      decoded: "<s>\u0939\u093f\u0926\u0940 </s>",
    },
  },
};
