import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { DRIZZLE } from '../../ledger/account.service';
import { hasRole } from './roles';

type Db = NodePgDatabase<typeof schema>;

export const REQUIRES_MERCHANT = 'requiresMerchant';

/** Mark a route as a desk's own, not any signed-in account's. */
export const RequiresMerchant = () => SetMetadata(REQUIRES_MERCHANT, true);

/**
 * The desk gate (PRD §9.2).
 *
 * `MoneyGateGuard` asks whether this account may touch money at all; it has
 * never asked who they are. So every `/p2p/merchant/*` route was reachable
 * by any verified account, and a caller without a desk got whatever the
 * service happened to do with a missing profile — an empty list here, a 404
 * there. None of that leaked another desk's data, because every one of these
 * services scopes its query to the caller, but "no settlements" and "you are
 * not a merchant" are different answers and only one of them is true.
 *
 * Read from the database on each call, like `AdminGuard`: a token minted
 * before a desk was closed must not outlive it.
 *
 * Deliberately not on `POST merchant/desk` — that route is how the role is
 * granted — nor on `GET merchant/desk`, which answers "do you have a desk"
 * and must be able to say no.
 */
@Injectable()
export class MerchantGuard implements CanActivate {
  constructor(
    @Inject(DRIZZLE) private readonly db: Db,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const gated = this.reflector.getAllAndOverride<boolean>(REQUIRES_MERCHANT, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!gated) return true;

    const req = context.switchToHttp().getRequest<{ user?: { sub: string } }>();
    const userId = req.user?.sub;
    if (!userId || !(await hasRole(this.db, userId, 'MERCHANT'))) {
      throw new ForbiddenException(
        'This is a merchant desk route. Open a desk first.',
      );
    }
    return true;
  }
}
