/** At most so many at once for each key; the others wait their turn. One busy clinic then slows itself down, not everybody. */
export class Slots {
  private readonly used = new Map<string, { running: number; waiting: (() => void)[] }>();
  constructor(private readonly limit: number) {}

  async run<T>(key: string, work: () => Promise<T>): Promise<T> {
    const s = this.used.get(key) ?? { running: 0, waiting: [] };
    this.used.set(key, s);
    if (s.running < this.limit) s.running++;
    else await new Promise<void>((resolve) => s.waiting.push(resolve)); // the finished one hands its place over
    try {
      return await work();
    } finally {
      const next = s.waiting.shift();
      if (next) next();
      else if (--s.running === 0) this.used.delete(key);
    }
  }
}
