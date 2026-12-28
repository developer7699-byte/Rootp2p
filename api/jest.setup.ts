/**
 * Tests read their database URL from `api/.env`, the same file the
 * application uses. Before this existed the suite silently fell back to a
 * hardcoded localhost URL, so it could pass against whatever PostgreSQL
 * happened to be installed on the machine rather than the one the project
 * runs on.
 */
import { config } from 'dotenv';
import { resolve } from 'path';

config({ path: resolve(__dirname, '.env') });

// The seed endpoint is fail-closed (gated on ALLOW_SEED=true). Tests bootstrap
// reference data through it, so enable it for the whole suite unless a test
// deliberately unsets it.
process.env.ALLOW_SEED ??= 'true';

// `StoreModule` builds its `SecretBox` at wiring time and `SecretBox` refuses
// to construct without a key list, so an absent key does not disable the
// store — it stops the whole AppModule from booting, and every e2e suite with
// it. A machine with a real entry in `api/.env` keeps using it; all-zero
// material otherwise, which is fine for a test and obvious to anyone reading
// a failure. `||=` rather than `??=` because an empty string is exactly as
// unusable as an unset variable here, and setting it empty is how a run
// simulates CI's absent one (dotenv will not overwrite a set variable).
process.env.GIFTCARD_ENCRYPTION_KEYS ||=
  'test-throwaway:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';

// `StoreModule` also builds a `CodeFingerprint` at wiring time, from a
// second, separate secret (`GIFTCARD_FINGERPRINT_KEY`) that fails closed
// the same way. Same reasoning as above: a throwaway 32-byte key here, a
// real one wherever `api/.env` carries one.
process.env.GIFTCARD_FINGERPRINT_KEY ||=
  'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=';

// `PayModule` builds `ObjectStore` at wiring time, and that constructor
// refuses to start without S3 settings. An absent key does not disable
// evidence upload — it stops the whole AppModule, and Google sign-in with
// it. Tests that never touch a bucket still have to boot the app.
process.env.S3_ENDPOINT ||= 'http://localhost:9010';
process.env.S3_BUCKET ||= 'fundfusion-evidence';
process.env.S3_ACCESS_KEY ||= 'fundfusion';
process.env.S3_SECRET_KEY ||= 'fundfusion_dev_only';

/**
 * No test reaches the live mail provider.
 *
 * `api/.env` carries a real `RESEND_API_KEY`, and `emailSenderFrom()` binds
 * the real sender whenever one is present — so every e2e registration was
 * posting to Resend, and on the shared sender it refused each one and turned
 * a sign-up into a 500. A suite that depends on an external provider is not
 * testing this system, and a suite that can mail a real address is worse
 * than that. The logging sender is the binding for every test run.
 */
// Blanked rather than deleted: Nest's ConfigModule reads `.env` again at
// bootstrap and fills in any key process.env does not already have, so a
// deleted one comes straight back. An empty key binds the logging sender.
process.env.RESEND_API_KEY = '';
