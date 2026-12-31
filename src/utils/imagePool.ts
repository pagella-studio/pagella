// A window shares one bounded LRU. Cache only completed reads. In-flight
// callers share the promise even when the result is too large to retain.
export class ImagePool<T> {
  private entries = new Map<string, { value: T; bytes: number }>();
  private flights = new Map<string, Promise<T>>();
  private used = 0;
  get bytes() { return this.used; }
  private limit: number;
  private readonly maxEntries: number;
  constructor(limit: number, maxEntries: number) {
    this.limit = limit;
    this.maxEntries = maxEntries;
  }

  load(key: string, read: () => Promise<T>, size: (value: T) => number): Promise<T> {
    const hit = this.entries.get(key);
    if (hit) {
      this.entries.delete(key);
      this.entries.set(key, hit);
      return Promise.resolve(hit.value);
    }
    const pending = this.flights.get(key);
    if (pending) return pending;
    const task = Promise.resolve().then(read).then(value => {
      if (this.flights.get(key) !== task) return value;
      const bytes = size(value);
      if (bytes <= this.limit) {
        this.entries.set(key, { value, bytes });
        this.used += bytes;
        this.trim(this.limit);
      }
      return value;
    }).finally(() => {
      if (this.flights.get(key) === task) this.flights.delete(key);
    });
    this.flights.set(key, task);
    return task;
  }

  trim(limit: number) {
    this.limit = limit;
    for (const [key, entry] of this.entries) {
      if (this.used <= limit && this.entries.size <= this.maxEntries) break;
      this.entries.delete(key);
      this.used -= entry.bytes;
    }
  }

  clear() {
    this.flights.clear();
    this.entries.clear();
    this.used = 0;
  }
}

export function imageBudget(memoryGiB: number, cores: number, busy: boolean) {
  const small = memoryGiB <= 4 || cores <= 4;
  return { bytes: (busy ? 12 : small ? 24 : 48) * 1024 ** 2,
    decodedBytes: (busy ? 96 : small ? 160 : 256) * 1024 ** 2,
    concurrent: busy ? 1 : small ? 2 : 4, margin: busy ? 400 : small ? 900 : 1800 };
}
