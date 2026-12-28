import { Inject, Injectable } from '@nestjs/common';
import { desc, eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../db/schema';
import { DRIZZLE } from '../ledger/account.service';

type Db = NodePgDatabase<typeof schema>;

export interface MerchantSettlement {
  id: string;
  grossInr: string;
  feeInr: string;
  netInr: string;
  status: string;
  createdAt: string;
}

/**
 * This desk's rupee settlements (`GET /v1/p2p/merchant/settlements`).
 *
 * The `settlement` table has always been merchant-scoped and no route ever
 * read it, so `/merchant/settlements` was the wallet activity list filtered
 * in the browser by a regular expression over the row's `type` string —
 * a guess at the engine's vocabulary that silently mis-filed anything the
 * pattern did not match.
 *
 * Scoped to the caller's own desk. No desk id is accepted, so there is
 * nothing to tamper with (PRD §13.5). Money stays a string: these are
 * NUMERIC(20,2) columns and nothing here adds them up.
 */
@Injectable()
export class MerchantSettlementService {
  constructor(@Inject(DRIZZLE) private readonly db: Db) {}

  async forUser(userId: string): Promise<MerchantSettlement[]> {
    const rows = await this.db
      .select({
        id: schema.settlement.id,
        grossInr: schema.settlement.grossInr,
        feeInr: schema.settlement.feeInr,
        netInr: schema.settlement.netInr,
        status: schema.settlement.status,
        createdAt: schema.settlement.createdAt,
      })
      .from(schema.settlement)
      .innerJoin(
        schema.merchantProfile,
        eq(schema.merchantProfile.id, schema.settlement.merchantId),
      )
      .where(eq(schema.merchantProfile.userId, userId))
      .orderBy(desc(schema.settlement.createdAt));

    return rows.map((r) => ({
      id: r.id,
      grossInr: String(r.grossInr),
      feeInr: String(r.feeInr),
      netInr: String(r.netInr),
      status: r.status,
      createdAt: r.createdAt.toISOString(),
    }));
  }
}
