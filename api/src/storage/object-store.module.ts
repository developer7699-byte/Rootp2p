import { Module } from '@nestjs/common';
import { ObjectStore } from './object-store';

/**
 * Injection token for `ObjectStore`. Nest cannot inject a concrete class
 * built by a factory under its own name reliably across modules, so this
 * follows the same `Symbol` + `useFactory` pattern as `FULFILMENT_PROVIDER`
 * and `ENGINE_ADMIN` in `store.module.ts`.
 */
export const OBJECT_STORE = Symbol('OBJECT_STORE');

/**
 * Payment evidence storage (UPI QR Pay, Task 1 of 2026-12-26-upi-qr-pay).
 *
 * Nothing imports this module yet — Task 6 wires the evidence upload route
 * to it. Credentials and the bucket come only from the environment, never a
 * settings table or an admin screen, and `ObjectStore` fails closed at
 * construction (see object-store.ts) rather than starting able to accept an
 * upload it can never read back.
 */
@Module({
  providers: [
    {
      provide: OBJECT_STORE,
      useFactory: () =>
        new ObjectStore({
          endpoint: process.env.S3_ENDPOINT ?? '',
          bucket: process.env.S3_BUCKET ?? '',
          accessKeyId: process.env.S3_ACCESS_KEY ?? '',
          secretAccessKey: process.env.S3_SECRET_KEY ?? '',
        }),
    },
  ],
  exports: [OBJECT_STORE],
})
export class ObjectStoreModule {}
