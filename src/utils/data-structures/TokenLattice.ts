/**
 * Represents a node in a token lattice.
 */
class TokenLatticeNode {
  token_id: number;
  node_id: number;
  pos: number;
  length: number;
  score: number;
  prev: TokenLatticeNode | null;
  backtrace_score: number;

  /**
   * Represents a node in a token lattice for a given sentence.
   * @param token_id The ID of the token associated with this node.
   * @param node_id The ID of this node.
   * @param pos The starting position of the token in the sentence.
   * @param length The length of the token.
   * @param score The score associated with the token.
   */
  constructor(
    token_id: number,
    node_id: number,
    pos: number,
    length: number,
    score: number,
  ) {
    this.token_id = token_id;
    this.node_id = node_id;
    this.pos = pos;
    this.length = length;
    this.score = score;
    this.prev = null;
    this.backtrace_score = 0.0;
  }

  /**
   * Returns a clone of this node.
   * @returns A clone of this node.
   */
  clone(): TokenLatticeNode {
    const n = new TokenLatticeNode(
      this.token_id,
      this.node_id,
      this.pos,
      this.length,
      this.score,
    );
    n.prev = this.prev;
    n.backtrace_score = this.backtrace_score;
    return n;
  }
}

/**
 * A lattice data structure to be used for tokenization.
 */
class TokenLattice {
  chars: string[];
  len: number;
  bos_token_id?: number;
  eos_token_id?: number;
  nodes: TokenLatticeNode[];
  begin_nodes: TokenLatticeNode[][];
  end_nodes: TokenLatticeNode[][];

  /**
   * Creates a new TokenLattice instance.
   *
   * @param sentence The input sentence to be tokenized.
   * @param bos_token_id The beginning-of-sequence token ID.
   * @param eos_token_id The end-of-sequence token ID.
   */
  constructor(sentence: string, bos_token_id?: number, eos_token_id?: number) {
    this.chars = Array.from(sentence);
    this.len = this.chars.length;
    this.bos_token_id = bos_token_id;
    this.eos_token_id = eos_token_id;
    this.nodes = [];
    this.begin_nodes = [];
    this.end_nodes = [];
    for (let i = 0; i <= this.len; ++i) {
      this.begin_nodes.push([]);
      this.end_nodes.push([]);
    }

    const bos = new TokenLatticeNode(this.bos_token_id ?? 0, 0, 0, 0, 0.0);
    const eos = new TokenLatticeNode(
      this.eos_token_id ?? 0,
      1,
      this.len,
      0,
      0.0,
    );
    this.nodes.push(bos.clone(), eos.clone());
    this.begin_nodes[this.len].push(eos);
    this.end_nodes[0].push(bos);
  }

  /**
   * Inserts a new token node into the token lattice.
   *
   * @param pos The starting position of the token.
   * @param length The length of the token.
   * @param score The score of the token.
   * @param token_id The token ID of the token.
   */
  insert(pos: number, length: number, score: number, token_id: number): void {
    const node_id = this.nodes.length;
    const node = new TokenLatticeNode(token_id, node_id, pos, length, score);
    this.begin_nodes[pos].push(node);
    this.end_nodes[pos + length].push(node);
    this.nodes.push(node);
  }

  /**
   * Implements the Viterbi algorithm to compute the most likely sequence of tokens.
   *
   * @returns The most likely sequence of tokens.
   */
  viterbi(): TokenLatticeNode[] {
    for (let pos = 0; pos <= this.len; ++pos) {
      // Choose the best prefix once, before adding the next token's score.
      // Adding it first can round two distinct scores to the same number.
      const incoming = this.end_nodes[pos];
      let best = incoming[0];
      if (!best || !this.begin_nodes[pos].length) return [];
      for (let i = 1; i < incoming.length; ++i) {
        if (incoming[i].backtrace_score > best.backtrace_score) {
          best = incoming[i];
        }
      }
      for (const node of this.begin_nodes[pos]) {
        node.prev = best.clone();
        node.backtrace_score = best.backtrace_score + node.score;
      }
    }

    const results: TokenLatticeNode[] = [];
    let node = this.begin_nodes[this.len][0].prev;
    while (node?.prev) {
      results.push(node.clone());
      node = node.prev;
    }
    return results.reverse();
  }

  /**
   * Get the text piece for a given node.
   * @param node The node to get the piece for.
   * @returns The text of the node.
   */
  piece(node: TokenLatticeNode): string {
    if (node.length === 1) return this.chars[node.pos];
    return this.chars.slice(node.pos, node.pos + node.length).join("");
  }

  /** Returns the pieces on the most likely path. */
  tokens(): string[] {
    return this.viterbi().map((node) => this.piece(node));
  }

  /** Returns the token IDs on the most likely path. */
  token_ids(): number[] {
    return this.viterbi().map((node) => node.token_id);
  }
}

export default TokenLattice;
