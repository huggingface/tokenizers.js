export interface TestConfigDefault {
  default: TestConfig;
}

export type TestConfig = Record<
  string,
  Record<
    string,
    {
      text: string;
      text_pair?: string;
      /** Output of the pre-tokenizer applied directly to text. */
      pre_tokens?: string[];
      tokens?: string[];
      ids?: number[];
      decoded?: string;
    }
  >
>;
