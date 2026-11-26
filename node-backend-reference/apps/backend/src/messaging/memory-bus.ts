/**
 * In-memory bus: same async semantics as a real broker (publish returns before handlers run),
 * which makes it perfect for tests. `drain()` waits until every queued message is handled.
 */
import type { EventEnvelope, EventHandler, MessageBus } from './types.js';

export class InMemoryBus implements MessageBus {
  readonly name = 'memory';
  readonly published: Array<{ topic: string; event: EventEnvelope }> = [];
  private handlers = new Map<string, EventHandler[]>();
  private inFlight = new Set<Promise<void>>();

  async publish<T>(topic: string, event: EventEnvelope<T>): Promise<void> {
    this.published.push({ topic, event: event as EventEnvelope });
    for (const handler of this.handlers.get(topic) ?? []) {
      const p: Promise<void> = new Promise<void>((resolve) => setImmediate(resolve))
        .then(() => handler(event as EventEnvelope))
        .catch(() => undefined) // a real broker would redeliver; handlers here own their errors
        .finally(() => this.inFlight.delete(p));
      this.inFlight.add(p);
    }
  }

  async subscribe<T>(topic: string, handler: EventHandler<T>): Promise<void> {
    const list = this.handlers.get(topic) ?? [];
    list.push(handler as EventHandler);
    this.handlers.set(topic, list);
  }

  async drain(): Promise<void> {
    while (this.inFlight.size) await Promise.all([...this.inFlight]);
  }

  async close(): Promise<void> {
    await this.drain();
    this.handlers.clear();
  }
}
