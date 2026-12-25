import { Module } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { DRIZZLE } from '../ledger/account.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { RateModule } from '../rates/rate.module';
import { RateAlertController } from './rate-alert.controller';
import { RateAlertService } from './rate-alert.service';

@Module({
  imports: [RateModule, NotificationsModule],
  controllers: [RateAlertController],
  providers: [
    {
      provide: DRIZZLE,
      useFactory: (db: DbService) => db.db,
      inject: [DbService],
    },
    RateAlertService,
  ],
  exports: [RateAlertService],
})
export class RateAlertsModule {}
