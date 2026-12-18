import { spawnSync } from "node:child_process";
import { ByteLevelPostProcessor, Tokenizer, Unigram, type Model, type PostProcessedOutput, type PostProcessor } from "@huggingface/tokenizers";

const IMPORT = `{ Tokenizer }`;
const MODULE_NAME = "@huggingface/tokenizers";

const CODE_BODY = `
const modelId = "hf-internal-testing/tiny-random-LlamaForCausalLM";
const tokenizerJson = await fetch(\`https://huggingface.co/\${modelId}/resolve/main/tokenizer.json\`).then(res => res.json());
const tokenizerConfig = await fetch(\`https://huggingface.co/\${modelId}/resolve/main/tokenizer_config.json\`).then(res => res.json());

// Create tokenizer
const tokenizer = new Tokenizer(tokenizerJson, tokenizerConfig);

// Tokenize text
const tokens = tokenizer.tokenize('Hello World');
const encoded = tokenizer.encode('Hello World');
const decoded = tokenizer.decode(encoded.ids);

console.log(tokens);
console.log(encoded);
console.log(decoded);
`;

const TARGET_OUTPUT = `[ '▁Hello', '▁World' ]
{
  ids: [ 1, 15043, 2787 ],
  tokens: [ '<s>', '▁Hello', '▁World' ],
  attention_mask: [ 1, 1, 1 ]
}
<s> Hello World
`;

const wrap_async_iife = (code: string) => `(async function() { ${code} })();`;

const check = (code: string, module = false) => {
  const args = ["-e", code];
  if (module) args.push("--input-type=module");
  const { status, stdout, stderr } = spawnSync("node", args);
  expect(stderr.toString()).toEqual(""); // No warnings or errors are printed
  expect(stdout.toString()).toEqual(TARGET_OUTPUT); // The output should match
  expect(status).toEqual(0); // The process should exit cleanly
};

describe("Testing the bundle", () => {
  it("ECMAScript Module (ESM)", () => {
    check(`import ${IMPORT} from "${MODULE_NAME}";${CODE_BODY}`, true);
  });

  it("CommonJS (CJS) with require", () => {
    check(`const ${IMPORT} = require("${MODULE_NAME}");${wrap_async_iife(CODE_BODY)}`);
  });

  it("CommonJS (CJS) with dynamic import", () => {
    check(`${wrap_async_iife(`const ${IMPORT} = await import("${MODULE_NAME}");${CODE_BODY}`)}`);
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
    const unigram: Adapter<Unigram> = new Unigram({ type: "Unigram", vocab: [["<unk>", 0], ["b", -1]], unk_id: 0 }, "");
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
