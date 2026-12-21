import { spawnSync } from "node:child_process";
import { ByteLevelPostProcessor, Tokenizer, Unigram, type Model, type PostProcessedOutput, type PostProcessor } from "@huggingface/tokenizers";
import fetchConfigById from "./utils/fetchConfigById";

describe("Testing the bundle", () => {
  // Use the same cached Llama fixture for all three ways of loading the package.
  let input: string;
  beforeAll(async () => {
    input = JSON.stringify(await fetchConfigById("Xenova/llama-tokenizer"));
  });

  function check(mode: "module" | "commonjs", load: string) {
    const code = `
      ${load}
      async function run(Tokenizer) {
        const { readFileSync } = await import("node:fs");
        const { tokenizerJson, tokenizerConfig } = JSON.parse(readFileSync(0, "utf8"));
        const tokenizer = new Tokenizer(tokenizerJson, tokenizerConfig);
        const tokens = tokenizer.tokenize("Hello World");
        const encoded = tokenizer.encode("Hello World");
        const decoded = tokenizer.decode(encoded.ids);
        console.log(JSON.stringify({ tokens, encoded, decoded }));
      }
    `;
    const { error, status, stdout, stderr } = spawnSync(process.execPath, [`--input-type=${mode}`, "-e", code], { input, encoding: "utf8" });
    if (error) throw error;
    expect(stderr).toBe("");
    expect(status).toBe(0);
    expect(JSON.parse(stdout)).toEqual({
      tokens: ["▁Hello", "▁World"],
      encoded: {
        ids: [1, 15043, 2787],
        tokens: ["<s>", "▁Hello", "▁World"],
        attention_mask: [1, 1, 1],
      },
      decoded: "<s> Hello World",
    });
  }

  it("loads the ESM build with import", () => {
    check(
      "module",
      `
        import { Tokenizer } from "@huggingface/tokenizers";
        import assert from "node:assert/strict";
        assert(import.meta.resolve("@huggingface/tokenizers").endsWith(".mjs"));
        await run(Tokenizer);
      `,
    );
  });

  it("loads the CommonJS build with require", () => {
    check(
      "commonjs",
      `
        const { Tokenizer } = require("@huggingface/tokenizers");
        const assert = require("node:assert/strict");
        assert(require.resolve("@huggingface/tokenizers").endsWith(".cjs"));
        run(Tokenizer);
      `,
    );
  });

  it("loads the ESM build with dynamic import from CommonJS", () => {
    check(
      "commonjs",
      `
        import("@huggingface/tokenizers").then((esm) => {
          const assert = require("node:assert/strict");
          assert.equal("default" in esm, false);
          return run(esm.Tokenizer);
        });
      `,
    );
  });
});

// Type-check against the published package, including its generated declarations.
describe("Public tokenizer components", () => {
  const createTokenizer = () =>
    new Tokenizer(
      {
        model: { type: "WordPiece", vocab: { a: 1 } },
        added_tokens: [],
        decoder: null,
        normalizer: null,
        pre_tokenizer: null,
        post_processor: null,
      },
      {},
    );

  it("accepts callable model adapters with only public members", () => {
    // Pick removes private members and the call signature. Restore only the call.
    type Adapter<T extends Model> = Pick<T, keyof T> & ((tokens: string[]) => string[]);
    const tokenizer = createTokenizer();
    const unigram: Adapter<Unigram> = new Unigram(
      {
        type: "Unigram",
        vocab: [
          ["<unk>", 0],
          ["b", -1],
        ],
        unk_id: 0,
      },
      "",
    );
    const model: Adapter<Model> = unigram satisfies Unigram;
    tokenizer.model = model;
    expect(tokenizer.encode("b").ids).toEqual([1]);
  });

  it("accepts a null pair and preserves the original arrays on a direct ByteLevel call", () => {
    const processor = new ByteLevelPostProcessor({ type: "ByteLevel" });
    const tokens = ["<0x61>", "<0x61>"];
    const context = { ids: [1, 2], resolve_id: () => 9 };
    const pair: PostProcessedOutput["tokens_pair"] = null;
    const result = processor.post_process(tokens, pair, true, context);
    expect(result.tokens).toBe(tokens);
    expect(result.tokens_pair).toBeNull();
    expect(result.ids).toBe(context.ids);
  });

  it("keeps a subclass's own process_encoding helper separate from built-in processing", () => {
    class CustomByteLevel extends ByteLevelPostProcessor {
      private process_encoding(tokens: string[]) {
        return tokens.map((token) => token.toUpperCase());
      }

      uppercase(tokens: string[]) {
        return this.process_encoding(tokens);
      }
    }

    const tokenizer = createTokenizer();
    const custom = new CustomByteLevel({ type: "ByteLevel" });
    const processor: PostProcessor = custom;
    tokenizer.post_processor = processor satisfies ByteLevelPostProcessor;
    expect(custom.uppercase(["a"])).toEqual(["A"]);
    expect(tokenizer.tokenize("a")).toEqual(["a"]);
    expect(tokenizer.encode("a").ids).toEqual([1]);
  });
});
