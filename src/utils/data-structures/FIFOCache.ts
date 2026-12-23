/**
 * A simple First In, First Out (FIFO) cache implementation in JavaScript.
 * This cache stores key-value pairs and evicts the oldest item
 * when the capacity is exceeded.
 */
class FIFOCache<K, V> {
  private capacity: number;
  private cache: Map<K, V>;
  /** Kept between evictions, as a new iterator would have to skip every deleted key. */
  private oldest_keys?: Iterator<K>;

  /**
   * Creates a FIFOCache instance.
   * @param capacity The maximum number of items the cache can hold.
   */
  constructor(capacity: number) {
    this.capacity = capacity;
    this.cache = new Map();
  }

  /**
   * Retrieves the value associated with the given key.
   * @param key The key to retrieve.
   * @returns The value associated with the key, or undefined if the key does not exist.
   */
  get(key: K): V | undefined {
    return this.cache.get(key);
  }

  /**
   * Inserts or updates the key-value pair in the cache.
   * If the cache exceeds its capacity, the oldest item is evicted.
   * @param key The key to add or update.
   * @param value The value to associate with the key.
   */
  put(key: K, value: V): void {
    this.cache.set(key, value);
    if (this.cache.size > this.capacity) {
      this.oldest_keys ??= this.cache.keys();
      this.cache.delete(this.oldest_keys.next().value);
    }
  }

  /**
   * Clears the cache.
   */
  clear(): void {
    this.cache.clear();
    this.oldest_keys = undefined;
  }
}

export default FIFOCache;
