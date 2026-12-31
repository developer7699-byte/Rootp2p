import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../db/schema';
import { DRIZZLE } from '../ledger/account.service';

type Db = NodePgDatabase<typeof schema>;

export interface AuditRecord {
  actorId: string | null;
  action: string;
  entity: string;
  entityId: string;
  /** PRD §9.4: every privileged action requires a typed reason code. */
  reason: string;
  oldValue?: unknown;
  newValue?: unknown;
  ipAddress?: string | null;
}

@Injectable()
export class AuditService {
  constructor(@Inject(DRIZZLE) private readonly db: Db) {}

  /**
   * Writes the row, optionally inside a caller's transaction.
   *
   * **The `tx` is the exception, not the habit.** Most callers deliberately
   * record *after* their transaction commits — the rule `b57ec8f` set across
   * the vault — because an audit row written inside a transaction that then
   * rolls back is a permanent record of something that never happened. Pass
   * a `tx` only where the opposite failure is the real one: a money or status
   * decision taken deep inside a transaction the caller cannot return from,
   * where an audit row written outside it would survive a rollback and
   * describe an order that was never touched. `StoreSettlementService` is
   * that case — `broadcast` and the late-report note are both reached from
   * inside `advance`'s single transaction.
   */
  async record(entry: AuditRecord, tx?: Db): Promise<string> {
    const reason = entry.reason?.trim() ?? '';
    if (!reason) {
      throw new BadRequestException(
        'A privileged action needs a reason code. An audit row that explains nothing is worse than none — it looks like oversight while providing none.',
      );
    }

    const [row] = await (tx ?? this.db)
      .insert(schema.auditLog)
      .values({
        actorId: entry.actorId,
        action: entry.action,
        entity: entry.entity,
        entityId: entry.entityId,
        reason,
        oldValue: entry.oldValue ?? null,
        newValue: entry.newValue ?? null,
        ipAddress: entry.ipAddress ?? null,
      })
      .returning({ id: schema.auditLog.id });

    return row.id;
  }
}
