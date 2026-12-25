import { Module } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { DRIZZLE } from '../ledger/account.service';
import { P2pModule } from '../p2p/p2p.module';
import { OrderService } from '../p2p/order.service';
import { QuoteService } from '../p2p/quote.service';
import { PaymentModule } from '../payment/payment.module';
import { PaymentMethodService } from '../payment/payment-method.service';
import { SettingsModule } from '../settings/settings.module';
import { PlatformSettingsService } from '../settings/platform-settings.service';
import { ObjectStore } from '../storage/object-store';
import {
  OBJECT_STORE,
  ObjectStoreModule,
} from '../storage/object-store.module';
import { PayController } from './pay.controller';
import { PayService } from './pay.service';

/**
 * UPI QR pay (PRD §7.8). No ledger or P2P logic of its own — it is the thin
 * seam that turns a scanned QR into the same sell order `P2pModule` already
 * knows how to confirm, with the rupees aimed at a shop instead of back at
 * the customer.
 *
 * `ObjectStoreModule` (Task 1) is imported here, not at `AppModule` level —
 * evidence upload/read-back (Task 6) is the only consumer, so this is the
 * narrowest place that makes the app boot depend on S3 credentials existing.
 */
@Module({
  imports: [PaymentModule, P2pModule, SettingsModule, ObjectStoreModule],
  controllers: [PayController],
  providers: [
    {
      provide: DRIZZLE,
      useFactory: (db: DbService) => db.db,
      inject: [DbService],
    },
    {
      provide: PayService,
      useFactory: (
        db: DbService,
        methods: PaymentMethodService,
        quotes: QuoteService,
        orders: OrderService,
        settings: PlatformSettingsService,
        objectStore: ObjectStore,
      ) =>
        new PayService(db.db, methods, quotes, orders, settings, objectStore),
      inject: [
        DbService,
        PaymentMethodService,
        QuoteService,
        OrderService,
        PlatformSettingsService,
        OBJECT_STORE,
      ],
    },
  ],
})
export class PayModule {}
