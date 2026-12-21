/** Position and length count Unicode code points. */
class TokenLatticeNode {
  token_id: number;
  node_id: number;
  pos: number;
  length: number;
  score: number;
  prev: TokenLatticeNode | null;
  backtrace_score: number;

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
    this.backtrace_score = 0;
  }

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

/** Full candidate graph for callers that inspect or customize Unigram paths. */
class TokenLattice {
  chars: string[];
  len: number;
  bos_token_id?: number;
  eos_token_id?: number;
  nodes: TokenLatticeNode[];
  begin_nodes: TokenLatticeNode[][];
  end_nodes: TokenLatticeNode[][];

  constructor(sentence: string, bos_token_id?: number, eos_token_id?: number) {
    this.chars = Array.from(sentence);
    this.len = this.chars.length;
    this.bos_token_id = bos_token_id;
    this.eos_token_id = eos_token_id;

    const bos = new TokenLatticeNode(bos_token_id ?? 0, 0, 0, 0, 0);
    const eos = new TokenLatticeNode(eos_token_id ?? 0, 1, this.len, 0, 0);
    this.nodes = [bos.clone(), eos.clone()];
    this.begin_nodes = [];
    this.end_nodes = [];
    for (let i = 0; i <= this.len; ++i) {
      this.begin_nodes.push([]);
      this.end_nodes.push([]);
    }
    this.begin_nodes[this.len].push(eos);
    this.end_nodes[0].push(bos);
  }

  /** Insert a candidate spanning [pos, pos + length). */
  insert(pos: number, length: number, score: number, token_id: number): void {
    const node_id = this.nodes.length;
    const node = new TokenLatticeNode(token_id, node_id, pos, length, score);
    this.begin_nodes[pos].push(node);
    this.end_nodes[pos + length].push(node);
    this.nodes.push(node);
  }

  /** Return the highest-scoring path, retaining the first candidate on ties. */
  viterbi(): TokenLatticeNode[] {
    for (let pos = 0; pos <= this.len; ++pos) {
      // Choose the best prefix once, before adding the next token's score.
      // Adding it first can round two distinct scores to the same number.
      const incoming = this.end_nodes[pos];
      const outgoing = this.begin_nodes[pos];
      if (!incoming.length || !outgoing.length) return [];
      let best = incoming[0];
      for (let i = 1; i < incoming.length; ++i) {
        if (incoming[i].backtrace_score > best.backtrace_score) {
          best = incoming[i];
        }
      }
      for (const node of outgoing) {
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

  /** Get the original text covered by a node. */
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
