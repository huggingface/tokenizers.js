/**
 * A cache with a fixed capacity that evicts its oldest entry when full.
 * Reads do not affect the order, which keeps cache hits cheap.
 */
class FIFOCache<K, V> {
  private capacity: number;
  private cache: Map<K, V>;
  /**
   * Walks the keys from oldest to newest. Kept between evictions, since a new
   * iterator would have to step over the entries that were already deleted.
   */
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
   * Inserts or updates the key-value pair in the cache. An updated key keeps its age.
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
