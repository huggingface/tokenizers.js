import fetchConfigById from "./utils/fetchConfigById";
import { Tokenizer } from "../src";

describe("Model storage", () => {
  const components = { added_tokens: [], normalizer: null, pre_tokenizer: null, post_processor: null, decoder: null };

  it.each([
    { name: "BPE", settings: { type: "BPE", ignore_merges: false }, data: { vocab: { a: 0, b: 1, ab: 2 }, merges: [["a", "b"]] } },
    { name: "WordPiece", settings: { type: "WordPiece", unk_token: "[UNK]", continuing_subword_prefix: "##" }, data: { vocab: { "[UNK]": 0, a: 1, ab: 2 } } },
    {
      name: "Unigram",
      settings: { type: "Unigram", unk_id: 0 },
      data: {
        vocab: [
          ["<unk>", 0],
          ["a", -1],
          ["ab", -0.5],
        ],
      },
    },
    { name: "Legacy", settings: {}, data: { vocab: { "<unk>": 0, a: 1, ab: 2 } } },
  ])("keeps $name settings without the input JSON or raw vocabulary", ({ settings, data }) => {
    const json = { ...components, model: { ...settings, ...data } };
    const input = structuredClone(json);
    const tokenizer = new Tokenizer(input, {});
    expect(input).toEqual(json);
    expect(Object.values(tokenizer)).not.toContain(input);
    expect(tokenizer.model.config).toEqual(settings);
    expect(tokenizer.encode("ab").ids).toEqual([2]);
    expect(tokenizer.decode([2])).toBe("ab");
  });

  it("keeps only the selected language's vocabulary for multilingual legacy models", () => {
    const vocab = { eng: { a: 0, b: 1 }, fra: { b: 0, é: 1 } };
    const tokenizer = new Tokenizer({ ...components, model: { vocab } }, { target_lang: "fra" });
    expect(tokenizer.model.config).not.toHaveProperty("vocab");
    expect(Object.fromEntries(tokenizer.get_vocab(false))).toEqual(vocab.fra);
    expect(tokenizer.id_to_token(1)).toBe("é");
  });

  it("recognizes a BPE model from its merges alone when the type is missing", () => {
    const model = { vocab: { a: 0, b: 1, ab: 2 }, merges: ["a b"] };
    const tokenizer = new Tokenizer({ ...components, model }, {});
    expect(tokenizer.model.config).not.toHaveProperty("merges");
    expect(tokenizer.encode("aba").ids).toEqual([2, 0]);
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
