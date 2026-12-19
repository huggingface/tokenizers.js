export const BASE_TEST_STRINGS = {
  SIMPLE: "How are you doing?",
  SIMPLE_WITH_PUNCTUATION: "You should've done this",
  NUMBERS: "0123456789 0 1 2 3 4 5 6 7 8 9 10 100 1000",
  TEXT_WITH_NUMBERS: "The company was founded in 2016.",
  PUNCTUATION: "A\n'll !!to?'d''d of, can't.",
  PYTHON_CODE: "def main():\n\tpass",
  JAVASCRIPT_CODE: "let a = obj.toString();\ntoString();",
  NEWLINES: "This\n\nis\na\ntest.",
  BASIC: "UNwant\u00e9d,running",
  CONTROL_TOKENS: "1\u00002\uFFFD3",
  HELLO_WORLD_TITLECASE: "Hello World",
  HELLO_WORLD_LOWERCASE: "hello world",
  CHINESE_ONLY: "生活的真谛是",
  LEADING_SPACE: "   leading space",
  TRAILING_SPACE: "trailing space   ",
  SURROUNDING_SPACE: "   surrounding space   ",
  DOUBLE_SPACE: "Hi  Hello",
  CURRENCY: "test $1 R2 #3 €4 £5 ¥6 ₣7 ₹8 ₱9 test",
  CURRENCY_WITH_DECIMALS: "I bought an apple for $1.00 at the store.",
  ELLIPSIS: "you…  ",
  TEXT_WITH_ESCAPE_CHARACTERS: "\u0079\u006F\u0075\u2026\u00A0\u00A0",
  TEXT_WITH_ESCAPE_CHARACTERS_2: "\u0079\u006F\u0075\u2026\u00A0\u00A0\u0079\u006F\u0075\u2026\u00A0\u00A0",
  TILDE_NORMALIZATION: "weird \uFF5E edge \uFF5E case",
  SPIECE_UNDERSCORE: "▁This ▁is ▁a ▁test ▁.",
  POPULAR_EMOJIS: "😂 👍 🤣 😍 😭 🎉 🙏 😊 🔥 😁 😅 🤗 😆 👏 ❤️ 💜 💚 💗 💙 🖤 😎 👌 🥳 💪 ✨ 👉 👀 💯 🎈 🙈 🙌 💀 👇 👋 ✅ 🎁 🌞 🌸 💰",
  MULTIBYTE_EMOJIS: "✨ 🤗 👁️ 👱🏻 🕵‍♂️ 🧙🏻‍♂ 👨🏻‍🌾 🧑‍🤝‍🧑 👩‍❤‍💋‍👨 👩‍👩‍👧‍👦 🧑🏻‍🤝‍🧑🏻 🏴󠁧󠁢󠁥󠁮󠁧󠁿 👨🏻‍❤️‍💋‍👨🏼", // 1 2 3 4 5 6 7 8 10 11 12 14 15
  ONLY_WHITESPACE: " \t\n",
};

export const BERT_TEST_STRINGS = {
  CHINESE_LATIN_MIXED: "ah\u535a\u63a8zz",
  SIMPLE_WITH_ACCENTS: "H\u00e9llo",
  MIXED_CASE_WITHOUT_ACCENTS: " \tHeLLo!how  \n Are yoU?  ",
  MIXED_CASE_WITH_ACCENTS: " \tHäLLo!how  \n Are yoU?  ",
  LOWER_CASE_WITH_SPECIAL_TOKENS: "[CLS]hello[MASK]world[SEP]",
  // A word-final "Σ" lowercases to "σ", while an explicit "ς" is kept
  GREEK_FINAL_SIGMA: "ΟΔΟΣ οδος",
};

// SentencePiece-specific test cases
export const SENTENCEPIECE_TEST_STRINGS = {
  SPECIAL_WITH_TRAILING_WHITESPACE: "<s>\n",
  SPECIAL_SURROUNDED_BY_WHITESPACE: " </s> test </s> ",
  SPECIAL_NO_WHITESPACE: "</s>test</s>",
};

// Additional test-cases for the Llama tokenizer, adapted from
// https://github.com/belladoreai/llama-tokenizer-js/blob/master/llama-tokenizer.js#L381-L452
export const LLAMA_TEST_STRINGS = {
  BPE_SCORES_PRIORITY_1: "grabbed",
  BPE_SCORES_PRIORITY_2: " grabbed",
  BPE_SCORES_PRIORITY_3: "           grabbed",
  NEWLINE: "\n",
  NEWLINES: "ax\n####\nboo",
  NEWLINE_WITH_LEADING_SPACE: " \n",
  TABS: "	tabs				out here",
  NEWLINE_AND_TAB: "\n\t\n",
  CHINESE_LETTER: "镇",
  EMOJIS_1: "🦙",
  EMOJIS_2: "🦙Ꙋ",
  EMOJIS_3: "Ꙋ🦙",
  PARAGRAPH: 'The llama (/ˈlɑːmə/; 🦙Spanish pronunciation: [ˈʎama]) (Lama glama) is a domesticated South American camelid, widely used as a meat and pack animal by Andean cultures since the Pre-Columbian era. Llamas are social animals and live with others as a herd. Their wool is soft and contains only a small amount of lanolin.[2] Llamas can learn simple tasks after a few repetitions. When using a pack, they can carry about 25 to 30% of their body weight for 8 to 13 km (5–8 miles).[3] The name llama (in the past also spelled "lama" or "glama") was adopted by European settlers from native Peruvians.[4] The ancestors of llamas are thought to have originated from the Great Plains of North America about 40 million years ago, and subsequently migrated to South America about three million years ago during the Great American Interchange. By the end of the last ice age (10,000–12,000 years ago), camelids were extinct in North America.[3] As of 2007, there were over seven million llamas and alpacas in South America and over 158,000 llamas and 100,000Ꙋ🦙 alpacas, descended from progenitors imported late in the 20th century, in the United States and Canada.[5] In Aymara mythology, llamas are important beings. The Heavenly Llama is said to drink water from the ocean and urinates as it rains.[6] According to Aymara eschatology, llamas will return to the water springs and lagoons where they come from at the end of time.[6]',
  IGNORE_MERGES: "Ne için gittiğimi falan bilmiyordum, Washington'da belirtilen bir yere rapor vermem gerekiyordu.",
};

export const VITS_TEST_STRINGS = {
  BASIC: "abcdefghijklmnopqrstuvwxyz01234567890",
  // Special treatment of characters in certain language
  SPECIAL_CHARACTERS: "ț ţ",
};

export const QWEN_TEST_STRINGS = {
  PUNCTUATION_SPLIT: "i'm i'M i've i've i'Ve i'vE i'VE",
};

export const WHISPER_TEST_STRINGS = {
  SPECIAL_TOKENS: "   <|startoftranscript|> <|en|>   ", // Tests lstrip+rstrip
};

export const BLENDERBOT_SMALL_TEST_STRINGS = {
  SPECIAL_TOKENS: "__start__hello world__end__",
  // The original (python) tokenizer simply joins by spaces (regardless of special tokens or not)
  WHITESPACE_1: "__start__ hey __end__", // --> ... --> "__start__ hey __end__"
  WHITESPACE_2: "__start__hey __end__", // --> ... --> "__start__ hey __end__"
};

export const T5_TEST_STRINGS = {
  // Tests the new T5 tokenizer, which uses a different prepend_scheme for its pre_tokenizer:
  // tokenizer._tokenizer.pre_tokenizer = Metaspace(add_prefix_space = True, replacement = "▁", prepend_scheme = "first")
  // See https://github.com/huggingface/transformers/pull/26678 for more information.
  //  - Old (incorrect): ['▁Hey', '▁', '</s>', '▁', '.', '▁how', '▁are', '▁you']
  //  - New (correct):   ['▁Hey', '▁', '</s>', '.', '▁how', '▁are', '▁you']
  PREPEND_SCHEME: "Hey </s>. how are you",
};

export const FALCON_TEST_STRINGS = {
  // Special case for splitting on 3 numbers
  NUMBERS_SPLIT: "12 and 123 and 1234",
};

export const ESM_TEST_STRINGS = {
  // Special tokens
  SPECIAL_TOKENS: "<unk><pad><mask><cls><eos><bos>",
  // Actual protein sequences
  PROTEIN_SEQUENCES_1: "ATTCCGATTCCGATTCCG",
  PROTEIN_SEQUENCES_2: "ATTTCTCTCTCTCTCTGAGATCGATCGATCGAT",
};

export const BLOOM_TEST_STRINGS = {
  END_OF_SENTENCE_PUNCTUATION: "test. test, test! test? test… test。 test， test、 test। test۔ test، test",
};

export const M2M_100_TEST_STRINGS = {
  TRANSLATION_INPUTS: "__en__ hello world</s>",
  HIDNI_TEXT: "जीवन एक चॉकलेट बॉक्स की तरह है।",
  CHINESE_TEXT: "生活就像一盒巧克力。",
};

// Test strings adapted from https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/String/normalize
export const NORMALIZATION_TEST_STRINGS = {
  DEFAULT_EXAMPLE: "\u0041\u006d\u00e9\u006c\u0069\u0065 | \u0041\u006d\u0065\u0301\u006c\u0069\u0065",
  CANONICAL_EQUIVALENCE_NORMALIZATION: "\u00F1 | \u006E\u0303",
  COMPATIBILITY_NORMALIZATION: "\uFB00 | \u0066\u0066",

  // Original | NFC | NFD | NFKC | NFKD
  COMBINED_EXAMPLE: "\u1E9B\u0323 | \u1E9B\u0323 | \u017F\u0323\u0307 | \u1E69 | \u0073\u0323\u0307",
};

export const YOUTU_TEST_STRINGS = {
  MIXED_HANGUL_ENGLISH: "a한글bcd한e글f",
};

export const AFMOE_TEST_STRINGS = {
  // Digits + first split: force chunking into 510-digit windows
  DIGITS_EXACT_510: "9".repeat(510),
  DIGITS_EXACT_1020: "8".repeat(1020),
  DIGITS_510_BOUNDARY: "1".repeat(511),
  DIGITS_510_MULTI_CHUNK: "7".repeat(1021),
  DIGITS_509_THEN_LETTER: `${"6".repeat(509)}a`,

  // Digits + second/third splits: optional 1-2 prefix, then groups of 3
  DIGITS_GROUP_4: "1234",
  DIGITS_GROUP_5: "12345",
  DIGITS_GROUP_6: "123456",
  DIGITS_GROUP_7: "1234567",
  DIGITS_GROUP_8: "12345678",
  DIGITS_GROUP_9: "123456789",
  DIGITS_GROUP_10: "1234567890",
  UNICODE_DIGITS_GROUPING: "١٢٣٤٥٦٧٨٩٠١", // Arabic-Indic digits (\p{Nd})

  // Script-isolation split (CJK / Kana / Thai / Lao / Khmer / Myanmar / Hangul)
  CJK_HIRAGANA_KATAKANA: "中文ひらがなカタカナ",
  CJK_EXTENSION_A: "㐀㐁",
  HALFWIDTH_KATAKANA: "ｶﾀｶﾅ",
  KANGXI_RADICALS: "⼀⼁⼂",
  THAI_LAO_KHMER: "ไทยລາວខ្មែរ",
  MYANMAR_HANGUL: "မြန်မာ한글",

  // Final split alternatives
  PUNCT_PLUS_LATIN: "!Hello #World",
  NON_LETTER_PREFIX_PLUS_LETTERS: "1abc 2def",
  LETTERS_WITH_COMBINING_MARKS: " cafe\u0301 nai\u0308ve",
  OPTIONAL_SPACE_PUNCT_BRANCH: " !!! ???",
  SYMBOL_RUN_WITH_NEWLINE: " $$$\n",
  WHITESPACE_BEFORE_NEWLINE: "x \t\r\n\ty",
  MIXED_NEWLINES_AND_SPACES: "line1\r\n\tline2\n\n",
  TRAILING_WHITESPACE: "ends with spaces   ",
  GENERAL_WHITESPACE: "a\tb  c",
};

// SentencePiece's `precompiled_charsmap` (nmt_nfkc) leaves two-part vowel signs typed as their components
// decomposed, while plain NFKC composes them (e.g. U+0D46 U+0D3E -> U+0D4A)
export const PRECOMPILED_CHARSMAP_TEST_STRINGS = {
  MALAYALAM_DECOMPOSED_VOWEL_SIGN_O: "\u0d0e\u0d28\u0d4d\u0d31\u0d46 \u0d2a\u0d46\u0d3e\u0d28\u0d4d\u0d28\u0d41",
  MALAYALAM_DECOMPOSED_VOWEL_SIGN_OO: "\u0d15\u0d3e\u0d23\u0d41\u0d28\u0d4d\u0d28\u0d41\u0d23\u0d4d\u0d1f\u0d32\u0d4d\u0d32\u0d47\u0d3e?",
  TAMIL_DECOMPOSED_VOWEL_SIGN_O: "\u0b95\u0bc6\u0bbe\u0b9f\u0bc1",
  BENGALI_DECOMPOSED_VOWEL_SIGN_O: "\u0995\u09c7\u09be\u09a5\u09be\u09df",
  ORIYA_DECOMPOSED_VOWEL_SIGN_O: "\u0b15\u0b47\u0b3e\u0b23",
  SEGMENTED_DIGITS: "\ud83e\udff0\ud83e\udff1\ud83e\udff9",
  MALAYALAM_CHILLU_WITH_ZERO_WIDTH_JOINER: "\u0d05\u0d35\u0d28\u0d4d\u200d \u0d35\u0d28\u0d4d\u0d28\u0d41.",
  EMOJI_ZWJ_SEQUENCE: "family \ud83d\udc68\u200d\ud83d\udc69\u200d\ud83d\udc67 ok",
  CYRILLIC_SUBSCRIPT_LETTERS: "x\ud838\udc51\ud838\udc52 y",
  SPACING_DIACRITICS: "caf\u00b4e na\u00a8ive 5\u00b0 \u00af\\_(\u30c4)_/\u00af",
  KATAKANA_VOICED_SOUND_MARKS: "\u30ab\u309b\u30ad\u309c \u30c6\u30b9\u30c8",
  GREEK_TONOS: "\u0384\u03b1 \u0385\u03b9 \u1fed\u1fee",
  ARABIC_PRESENTATION_FORMS: "\ufe70\ufe72 \ufef5",
  HALFWIDTH_KATAKANA: "\uff76\uff9e\uff9d\uff80\uff9e\uff91",
};

// Rust's Unicode-aware `\w` and `\s` decide where the Whitespace pre-tokenizer (`\w+|[^\w\s]+`) splits
export const WHITESPACE_PRETOKENIZER_TEST_STRINGS = {
  ACCENTED_WORDS_WITH_PUNCTUATION: "naïve café!",
  CYRILLIC_WITH_PUNCTUATION: "Привет, мир!",
  DEVANAGARI_WITH_PUNCTUATION: "अरे, गरीब",
  MALAYALAM_WITH_ZERO_WIDTH_JOINER: "അവന്‍ വന്നു.",
  BYTE_ORDER_MARK: "a﻿b",
};

// The Digits pre-tokenizer splits on every Unicode numeric character (Nd, Nl and No), like Rust's `char::is_numeric`
export const DIGITS_PRETOKENIZER_TEST_STRINGS = {
  ARABIC_INDIC_DIGITS: "١٢٣",
  SUPERSCRIPT_AND_CIRCLED_DIGITS: "a²b①",
  VULGAR_FRACTIONS: "½¼",
  ROMAN_NUMERAL: "Ⅷ VIII",
  MIXED_SCRIPT_DIGITS: "١٢ 12",
};

export const XLM_TEST_STRINGS = {
  // Precomposed letters lose their accents too, because the text is decomposed (NFD) first
  UPPERCASE_WITH_ACCENTS: "CAFÉ ÜBER ÅNGSTRÖM",
  // Only nonspacing marks (Mn) are removed: the vowel signs (Mc) stay, the anusvara (Mn) goes
  SPACING_MARKS: "हिंदी",
};
