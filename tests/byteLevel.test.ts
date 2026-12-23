import { ByteLevelDecoder, ByteLevelPreTokenizer } from "../src";

const create_decoder = () => new ByteLevelDecoder({ type: "ByteLevel" });
const text_decoder = new TextDecoder("utf-8", { ignoreBOM: true });

const ascii = String.fromCharCode(...Array(128).keys());

test.each(["", ascii, `${ascii}\x80`, "né 世界 😀 end", "👩‍🚀 a 👩‍🚀", "a \ud83d 😀 \ude00"])("maps and restores the UTF-8 bytes of %j", (text) => {
  const pre_tokenizer = new ByteLevelPreTokenizer({ type: "ByteLevel", use_regex: false });
  const bytes = new TextEncoder().encode(text);
  const mapped = Array.from(bytes, (byte) => pre_tokenizer.byte_encoder[byte]);
  expect(pre_tokenizer(text)).toEqual([mapped.join("")]);
  // Splitting the bytes across tokens does not change the text.
  expect(create_decoder()(mapped)).toBe(text_decoder.decode(bytes));
});

test.each(["[PA D]", "a😀b😀", "\ud83da\ude00", "漢ĠðŁĺĢ漢"])("decodes one byte per code point of %j", (text) => {
  // Characters outside the byte alphabet become 0.
  const decoder = create_decoder();
  const bytes = Uint8Array.from(text, (char) => decoder.byte_decoder[char]);
  expect(decoder([text])).toBe(text_decoder.decode(bytes));
});

test("decoding follows changes to the public byte mapping", () => {
  const decoder = create_decoder();
  const text = "aĠ漢a";
  expect(decoder([text])).toBe("a \0a");

  // All decoders share the default mapping.
  const space = decoder.byte_decoder["Ġ"];
  decoder.byte_decoder["Ġ"] = 95;
  expect(decoder([text])).toBe("a_\0a");
  decoder.byte_decoder["Ġ"] = space;

  decoder.byte_decoder = { ...decoder.byte_decoder, a: 98, 漢: 33 };
  expect(decoder([text])).toBe("b !b");
});
