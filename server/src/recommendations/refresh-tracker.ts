export class RefreshTracker {
  private readonly pending = new Set<Promise<unknown>>();

  track<T>(promise: Promise<T>): Promise<T> {
    this.pending.add(promise);
    const cleanup = () => {
      this.pending.delete(promise);
    };
    promise.then(cleanup, cleanup);
    return promise;
  }

  get size(): number {
    return this.pending.size;
  }

  async drain(): Promise<void> {
    await Promise.allSettled([...this.pending]);
  }
}
