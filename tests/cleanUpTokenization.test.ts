import { clean_up_tokenization, cleanup_rules } from "../src/utils/core";

test("matches applying every cleanup rule in order", () => {
  // decode_stream applies the rules one by one, so both forms must agree.
  const in_order = (text: string) => cleanup_rules.reduce((result, [from, to]) => result.replaceAll(from, to), text);
  const parts = [" ", "'", ".", "?", "!", ",", "n't", "m", "s", "ve", "re"];
  let texts = [""];
  for (let length = 1; length <= 5; ++length) {
    texts = texts.flatMap((text) => parts.map((part) => text + part));
    expect(texts.filter((text) => clean_up_tokenization(text) !== in_order(text))).toEqual([]);
  }
});
