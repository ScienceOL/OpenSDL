import { abortError } from "@liyanlabs/plugin-sdk";

export class ModuleRangeQueue {
  private active = 0;
  private readonly waiting = new Set<() => void>();

  async run<Result>(
    signal: AbortSignal,
    read: () => Promise<Result>,
  ): Promise<Result> {
    await this.acquire(signal);
    try {
      if (signal.aborted) throw abortError();
      return await read();
    } finally {
      this.active--;
      this.waiting.values().next().value?.();
    }
  }

  private acquire(signal: AbortSignal): Promise<void> {
    if (signal.aborted) return Promise.reject(abortError());
    if (this.active < 4) {
      this.active++;
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const enter = () => {
        this.waiting.delete(enter);
        signal.removeEventListener("abort", cancel);
        this.active++;
        resolve();
      };
      const cancel = () => {
        this.waiting.delete(enter);
        signal.removeEventListener("abort", cancel);
        reject(abortError());
      };
      this.waiting.add(enter);
      signal.addEventListener("abort", cancel, { once: true });
    });
  }
}
