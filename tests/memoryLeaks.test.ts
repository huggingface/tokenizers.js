import fetchConfigById from "./utils/fetchConfigById";
import { Tokenizer } from "../src";
import type { TokenizerJSON } from "../src/static/tokenizer";

describe("Model storage", () => {
  const components: Omit<TokenizerJSON, "model"> = { added_tokens: [], normalizer: null, pre_tokenizer: null, post_processor: null, decoder: null };
  const vocab = { a: 0, b: 1, ab: 2, "<unk>": 3 };
  const scored = Object.keys(vocab).map((token) => [token, -1]);

  it.each([
    { name: "BPE", settings: { type: "BPE", ignore_merges: false }, data: { vocab, merges: [["a", "b"]] } },
    { name: "WordPiece", settings: { type: "WordPiece", unk_token: "<unk>", continuing_subword_prefix: "##" }, data: { vocab } },
    { name: "Unigram", settings: { type: "Unigram", unk_id: 3 }, data: { vocab: scored } },
    { name: "Legacy", settings: {}, data: { vocab } },
  ])("keeps $name settings without the input JSON or raw vocabulary", ({ settings, data }) => {
    const json = { ...components, model: { ...settings, ...data } };
    const input = structuredClone(json);
    const tokenizer = new Tokenizer(input, {});
    expect(input).toEqual(json);
    expect(Object.values(tokenizer)).not.toContain(input);
    expect(tokenizer.model.config).toEqual(settings);
    expect(Object.fromEntries(tokenizer.get_vocab(false))).toEqual(vocab);
    expect(tokenizer.encode("ab").ids).toEqual([2]);
    expect(tokenizer.decode([2])).toBe("ab");
  });

  it("lets the raw vocabulary and merges of a BPE model be garbage-collected", async () => {
    const load = () => {
      const model = { type: "BPE" as const, ignore_merges: false, vocab: { ...vocab }, merges: [["a", "b"]] as [string, string][] };
      return { tokenizer: new Tokenizer({ ...components, model }, {}), raw: [new WeakRef(model.vocab), new WeakRef(model.merges)] };
    };
    const { tokenizer, raw } = load();
    // A WeakRef keeps its target alive until the current task ends.
    await new Promise((resolve) => setTimeout(resolve));
    global.gc!();
    expect(raw.map((ref) => ref.deref())).toEqual([undefined, undefined]);
    expect(tokenizer.encode("ab").ids).toEqual([2]);
  });

  it("loads only the selected language of a multilingual model", () => {
    const model = { vocab: { eng: vocab, fra: { b: 0, é: 1 } } };
    const tokenizer = new Tokenizer({ ...components, model }, { target_lang: "fra" });
    expect(tokenizer.model.config).not.toHaveProperty("vocab");
    expect(Object.fromEntries(tokenizer.get_vocab(false))).toEqual(model.vocab.fra);
    expect(tokenizer.id_to_token(1)).toBe("é");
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
