/**
 * TOPIC: Database migrations (forward-only, ordered, recorded in schema_migrations).
 * Run: npm run migrate
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv } from '../config/env.js';
import { createPool, transaction, type Db } from './pool.js';

const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');

export async function migrate(adminPool: Db, log: (msg: string) => void = console.log): Promise<string[]> {
  await adminPool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
  const { rows } = await adminPool.query<{ name: string }>('SELECT name FROM schema_migrations');
  const applied = new Set(rows.map((r) => r.name));
  const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith('.sql')).sort();
  const ran: string[] = [];
  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = await readFile(path.join(MIGRATIONS_DIR, file), 'utf8');
    await transaction(adminPool, async (tx) => {
      await tx.query(sql);
      await tx.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
    });
    log(`applied ${file}`);
    ran.push(file);
  }
  return ran;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // DATABASE_ADMIN_URL directly, or derived from DB_* vars on AWS (see config/env.ts)
  const url = process.env.DATABASE_ADMIN_URL ?? loadEnv().DATABASE_ADMIN_URL;
  const pool = createPool(url, 1);
  migrate(pool)
    .then((ran) => console.log(ran.length ? 'migrations done' : 'already up to date'))
    .finally(() => pool.end());
}
