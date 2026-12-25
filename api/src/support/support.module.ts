import { Module } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { DRIZZLE } from '../ledger/account.service';
import { SupportController } from './support.controller';
import { SupportService } from './support.service';

/** Support tickets (PRD §14, M6), shared by the customer and merchant panels. */
@Module({
  controllers: [SupportController],
  providers: [
    {
      provide: DRIZZLE,
      useFactory: (db: DbService) => db.db,
      inject: [DbService],
    },
    SupportService,
  ],
  exports: [SupportService],
})
export class SupportModule {}
