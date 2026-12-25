import { NodePgDatabase, drizzle } from 'drizzle-orm/node-postgres';
import { Pool, types } from 'pg';
import * as schema from '../db/schema';

/**
 * PRD §13.4: never mock PostgreSQL in a ledger test. The behaviour under test
 * IS the database — its row locking, its NUMERIC scale, its unique indexes.
 * A mock would only prove the mock agrees with itself.
 */
types.setTypeParser(types.builtins.NUMERIC, (v: string) => v);
types.setTypeParser(types.builtins.INT8, (v: string) => v);

const TEST_URL =
  process.env.TEST_DATABASE_URL ??
  'postgresql://fundfusion:fundfusion_dev_only@localhost:5433/fundfusion_test';

export interface TestDb {
  db: NodePgDatabase<typeof schema>;
  pool: Pool;
  reset: () => Promise<void>;
  close: () => Promise<void>;
}

export function makeTestDb(options: { max?: number } = {}): TestDb {
  const pool = new Pool({
    connectionString: TEST_URL,
    max: options.max,
    // A borrowed-connection bug must fail, not hang forever.
    connectionTimeoutMillis: options.max ? 2_000 : undefined,
  });
  const db = drizzle(pool, { schema, casing: 'snake_case' });

  return {
    db,
    pool,
    /**
     * Empties every table in the public schema.
     *
     * This was `TRUNCATE ... RESTART IDENTITY CASCADE` over a hand-maintained
     * list. Two things were wrong with it. TRUNCATE recreates a relation file
     * per table *and per index*, which costs nothing on an SSD and over a
     * second on Docker's filesystem — adding fourteen unique indexes pushed a
     * median reset from 680 ms to 2250 ms with a 5509 ms spike, past jest's
     * 5000 ms hook budget, and the resulting failures appeared in whichever
     * spec was unlucky rather than anywhere near the cause. And the list had to
     * be kept in step with the schema by hand; `RESTART IDENTITY` was carrying
     * its weight for nothing, since not one column in it is an identity or a
     * serial.
     *
     * `session_replication_role = replica` suppresses user triggers for the
     * session, which does two jobs: delete order stops mattering, so no
     * dependency list is needed, and `audit_log_no_update` — which refuses
     * every per-row DELETE on the audit trail — does not block the reset. That
     * is the same bypass TRUNCATE relied on, stated explicitly.
     *
     * Measured at 1 ms median, 28 ms worst, against 1637 ms and 4588 ms before.
     */
    reset: async () => {
      const { rows } = await pool.query<{ tablename: string }>(
        `SELECT tablename FROM pg_tables
          WHERE schemaname = 'public' AND tablename <> '__drizzle_migrations'`,
      );
      const deletes = rows
        .map((r) => `DELETE FROM "${r.tablename}";`)
        .join('\n');

      await pool.query(
        `SET session_replication_role = replica;\n${deletes}\nSET session_replication_role = origin;`,
      );
    },
    close: async () => {
      await pool.end();
    },
  };
}

/**
 * A user row is the minimum context a wallet needs.
 *
 * ACTIVE **and carrying a security factor**, because that is what an
 * onboarded account is: PRD §9.1 requires one before any money operation,
 * and `OrderService.confirm` enforces it on the sell side. Seeding a user
 * without one modelled an account that cannot exist past onboarding, and
 * every spec that confirmed a sell order failed on a precondition it was not
 * written to be about.
 *
 * A spec whose subject *is* that gate clears the column itself — see
 * `order.service.spec.ts`. Seeding the normal case and opting out for the
 * exception keeps the precondition from drowning out 113 other subjects.
 */
export async function seedUser(
  pool: Pool,
  email = 'ledger@example.test',
): Promise<string> {
  const res = await pool.query(
    `INSERT INTO "user" (email, password_hash, display_name, status, security_method)
     VALUES ($1, 'x', 'Ledger Test', 'ACTIVE', 'TOTP') RETURNING id`,
    [email],
  );
  return (res.rows[0] as { id: string }).id;
}

/** A merchant is a user plus an ACTIVE profile (PRD §6.5). */
export async function seedMerchant(
  pool: Pool,
  email: string,
): Promise<{ userId: string; merchantId: string }> {
  const userId = await seedUser(pool, email);
  const res = await pool.query(
    `INSERT INTO merchant_profile (user_id, desk_name, status, buy_enabled, sell_enabled)
     VALUES ($1, $2, 'ACTIVE', true, true) RETURNING id`,
    [userId, `desk-${email}`],
  );
  return { userId, merchantId: (res.rows[0] as { id: string }).id };
}

export async function seedAsset(pool: Pool, symbol = 'USDT'): Promise<string> {
  const res = await pool.query(
    `INSERT INTO asset (symbol, name, decimals, kind)
     VALUES ($1, 'Tether USD', 18, 'CRYPTO') RETURNING id`,
    [symbol],
  );
  return (res.rows[0] as { id: string }).id;
}
