import { Module } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { DRIZZLE } from '../ledger/account.service';
import { GiftCardApiController } from './gift-card-api.controller';
import { GiftCardApiService } from './gift-card-api.service';
import {
  TELEGRAM_INQUIRY_SENDER,
  TelegramInquirySender,
} from './telegram-inquiry.sender';

@Module({
  controllers: [GiftCardApiController],
  providers: [
    {
      provide: DRIZZLE,
      useFactory: (db: DbService) => db.db,
      inject: [DbService],
    },
    GiftCardApiService,
    {
      provide: TELEGRAM_INQUIRY_SENDER,
      useFactory: () => new TelegramInquirySender(),
    },
  ],
})
export class GiftCardApiModule {}
