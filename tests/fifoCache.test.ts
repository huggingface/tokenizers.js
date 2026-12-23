import FIFOCache from "../src/utils/data-structures/FIFOCache";

test.each([0, 1, 3, 50])("evicts the oldest entry at capacity %i", (capacity) => {
  const cache = new FIFOCache<number, number>(capacity);
  let expected: [number, number][] = [];
  let seed = 1;
  const random = (limit: number) => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return Math.floor((seed / 2 ** 32) * limit);
  };

  const keys = Array.from({ length: 2 * capacity + 2 }, (_, i) => i);
  for (let step = 0; step < 3000; ++step) {
    if (random(500) === 0) {
      cache.clear();
      expected = [];
    } else {
      const key = random(keys.length);
      const entry = expected.find(([k]) => k === key);
      if (entry) entry[1] = step;
      else expected.push([key, step]);
      if (expected.length > capacity) expected.shift();
      cache.put(key, step);
    }
    // Reading every key must not change what is evicted next.
    const contents = new Map(expected);
    expect(keys.map((key) => cache.get(key))).toEqual(keys.map((key) => contents.get(key)));
  }
});
