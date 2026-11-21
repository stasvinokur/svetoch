export interface ResourceDescriptor<T extends object> {
  create(): T;
  destroy(resource: T): void;
}

export interface ResourceHandle<T extends object> {
  readonly current: T | null;
}

interface ResourceEntry {
  restore(): void;
  invalidate(): void;
  destroy(): void;
}

export class ResourceRegistry {
  private readonly entries: ResourceEntry[] = [];
  private available = true;

  register<T extends object>(descriptor: ResourceDescriptor<T>): ResourceHandle<T> {
    let current: T | null = this.available ? descriptor.create() : null;
    this.entries.push({
      restore: () => { current = descriptor.create(); },
      invalidate: () => { current = null; },
      destroy: () => {
        if (current !== null) descriptor.destroy(current);
        current = null;
      },
    });

    return { get current() { return current; } };
  }

  invalidate(): void {
    this.available = false;
    for (const entry of this.entries) entry.invalidate();
  }

  restore(): void {
    if (this.available) return;
    try {
      for (const entry of this.entries) entry.restore();
      this.available = true;
    } catch (error) {
      this.destroy();
      throw error;
    }
  }

  destroy(): void {
    this.available = false;
    for (let index = this.entries.length - 1; index >= 0; index--) {
      this.entries[index].destroy();
    }
  }
}
