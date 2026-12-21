import fetchConfigById from "./utils/fetchConfigById";
import { Tokenizer } from "../src";

describe("Model storage", () => {
  it.each([
    { name: "BPE", settings: { type: "BPE", ignore_merges: false }, data: { vocab: { a: 0, b: 1, ab: 2 }, merges: [["a", "b"]] } },
    { name: "WordPiece", settings: { type: "WordPiece", unk_token: "[UNK]", continuing_subword_prefix: "##" }, data: { vocab: { "[UNK]": 0, a: 1, ab: 2 } } },
    { name: "Unigram", settings: { type: "Unigram", unk_id: 0 }, data: { vocab: [["<unk>", 0], ["a", -1], ["ab", -0.5]] } },
    { name: "Legacy", settings: {}, data: { vocab: { "<unk>": 0, a: 1, ab: 2 } } },
  ])("keeps $name settings without the input JSON or raw vocabulary", ({ settings, data }) => {
    const json = { added_tokens: [], normalizer: null, pre_tokenizer: null, post_processor: null, decoder: null, model: { ...settings, ...data } };
    const input = structuredClone(json);
    const tokenizer = new Tokenizer(input, {});
    expect(input).toEqual(json);
    expect(Object.values(tokenizer)).not.toContain(input);
    expect(tokenizer.model.config).toEqual(settings);
    expect(tokenizer.encode("ab").ids).toEqual([2]);
    expect(tokenizer.decode([2])).toBe("ab");
  });
});

describe("Memory leak tests", () => {
  it("should not leak memory", async () => {
    expect(global.gc).toBeDefined();
    const modelId = "TinyLlama/TinyLlama-1.1B-Chat-v1.0";
    const { tokenizerJson, tokenizerConfig } = await fetchConfigById(modelId);
    const tokenizer = new Tokenizer(tokenizerJson, tokenizerConfig);

    // NB: Force garbage collection before measuring memory usage
    global.gc!();
    const startMemory = process.memoryUsage().heapUsed;
    for (let i = 0; i < 2500; ++i) {
      const s = `${i} ${i} `.repeat(i);
      tokenizer.encode(s);
    }
    global.gc!();
    const endMemory = process.memoryUsage().heapUsed;
    const memoryUsed = endMemory - startMemory;
    const memoryLimit = 1024 * 1024; // 1 MB
    expect(memoryUsed).toBeLessThan(memoryLimit);
  }, 30000); // Increase timeout to accommodate the memory leak test
});
