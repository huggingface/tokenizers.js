import { clean_up_tokenization, cleanup_rules } from "../src/utils/core";

test("matches applying every cleanup rule in order", () => {
  // decode_stream applies the rules one by one, so both forms must agree.
  const in_order = (text: string) => cleanup_rules.reduce((result, [from, to]) => result.replaceAll(from, to), text);
  const parts = [" ", "'", ".", ",", "n't", "s", "ve", "m"];
  const mismatches: string[] = [];
  let texts = [""];
  for (let length = 1; length <= 6; ++length) {
    texts = texts.flatMap((text) => parts.map((part) => text + part));
    for (const text of texts) {
      if (clean_up_tokenization(text) !== in_order(text)) mismatches.push(text);
    }
  }
  expect(mismatches).toEqual([]);
  // The parts above do not spell every rule.
  for (const [from, to] of cleanup_rules) {
    expect(clean_up_tokenization(`a${from}b`)).toBe(`a${to}b`);
  }
});
