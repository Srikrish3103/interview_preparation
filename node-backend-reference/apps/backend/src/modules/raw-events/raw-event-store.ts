/**
 * TOPIC: MongoDB (NoSQL) for a raw event archive.
 *
 * Why Mongo here and Postgres for costs?
 *  - Raw payloads from different K8s agents vary in shape -> schemaless documents fit.
 *  - Write-heavy, append-only, read by recency -> index {tenantId:1, receivedAt:-1}.
 *  - TTL index auto-deletes documents after 30 days (no cron job needed).
 *  - Money/aggregations/relations (tenants->clusters->costs) need joins + constraints -> Postgres.
 */
import { MongoClient, type Collection } from 'mongodb';

export interface RawEvent {
  eventId: string;
  tenantId: string;
  receivedAt: Date;
  source: string;
  body: Record<string, unknown>;
}

export interface RawEventStore {
  save(event: RawEvent): Promise<void>;
  listRecent(tenantId: string, limit: number): Promise<RawEvent[]>;
  close(): Promise<void>;
}

export class MongoRawEventStore implements RawEventStore {
  private constructor(
    private readonly client: MongoClient,
    private readonly col: Collection<RawEvent>,
  ) {}

  static async connect(url: string): Promise<MongoRawEventStore> {
    const client = await new MongoClient(url, { serverSelectionTimeoutMS: 3000 }).connect();
    const col = client.db().collection<RawEvent>('raw_events');
    await col.createIndex({ tenantId: 1, receivedAt: -1 });
    await col.createIndex({ eventId: 1 }, { unique: true });
    await col.createIndex({ receivedAt: 1 }, { expireAfterSeconds: 30 * 24 * 3600 });
    return new MongoRawEventStore(client, col);
  }

  async save(event: RawEvent): Promise<void> {
    // upsert keyed on eventId = idempotent write
    await this.col.updateOne({ eventId: event.eventId }, { $setOnInsert: event }, { upsert: true });
  }

  async listRecent(tenantId: string, limit: number): Promise<RawEvent[]> {
    // Tenant filter is mandatory: Mongo has no RLS, so isolation is enforced in code.
    return this.col.find({ tenantId }, { projection: { _id: 0 } }).sort({ receivedAt: -1 }).limit(limit).toArray();
  }

  async close(): Promise<void> {
    await this.client.close();
  }
}

export class InMemoryRawEventStore implements RawEventStore {
  private events: RawEvent[] = [];
  async save(event: RawEvent) {
    if (!this.events.some((e) => e.eventId === event.eventId)) this.events.push(event);
  }
  async listRecent(tenantId: string, limit: number) {
    return this.events
      .filter((e) => e.tenantId === tenantId)
      .sort((a, b) => b.receivedAt.getTime() - a.receivedAt.getTime())
      .slice(0, limit);
  }
  async close() {}
}
