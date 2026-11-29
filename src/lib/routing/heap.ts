/**
 * Binary min-heap parameterized by a strict total order comparator.
 */
export class MinHeap<T> {
  private readonly items: T[] = [];

  constructor(private readonly compare: (a: T, b: T) => number) {}

  get size(): number {
    return this.items.length;
  }

  push(item: T): void {
    this.items.push(item);
    this.bubbleUp(this.items.length - 1);
  }

  pop(): T | undefined {
    const len = this.items.length;
    if (len === 0) return undefined;
    const top = this.items[0];
    const last = this.items.pop()!;
    if (len > 1) {
      this.items[0] = last;
      this.sinkDown(0);
    }
    return top;
  }

  private bubbleUp(idx: number): void {
    const item = this.items[idx];
    while (idx > 0) {
      const parentIdx = (idx - 1) >> 1;
      const parent = this.items[parentIdx];
      if (this.compare(item, parent) >= 0) break;
      this.items[idx] = parent;
      idx = parentIdx;
    }
    this.items[idx] = item;
  }

  private sinkDown(idx: number): void {
    const len = this.items.length;
    const item = this.items[idx];
    while (true) {
      const leftIdx = idx * 2 + 1;
      if (leftIdx >= len) break;
      const rightIdx = leftIdx + 1;
      let bestIdx = leftIdx;
      if (rightIdx < len && this.compare(this.items[rightIdx], this.items[leftIdx]) < 0) {
        bestIdx = rightIdx;
      }
      if (this.compare(this.items[bestIdx], item) >= 0) break;
      this.items[idx] = this.items[bestIdx];
      idx = bestIdx;
    }
    this.items[idx] = item;
  }
}
