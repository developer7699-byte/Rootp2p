/**
 * The displayed product name. PRD §11: renaming the product is a config
 * change, not a sweep through the codebase. An empty value falls back so the
 * UI never renders an empty string.
 */
export const PLATFORM_NAME = import.meta.env.VITE_PLATFORM_NAME || 'RootP2P'

/**
 * The build this bundle came from: the package version and the commit it was
 * built at, both injected by `define` in vite.config.ts. A support ticket can
 * then name exactly what a customer is running, which a hand-typed version
 * string could not — it was written once and never touched again. The
 * fallbacks cover vitest, which does not load vite.config.ts.
 */
export const APP_BUILD = `v${import.meta.env.VITE_APP_VERSION ?? '0.0.0'} (${import.meta.env.VITE_BUILD_SHA ?? 'dev'})`

/**
 * Where a merchant or customer reaches a human.
 *
 * These were three string literals inside `MerchantProfilePage`, alongside a
 * fixed "24/7 Desk" label that nothing honoured. They are display config in
 * exactly the sense `PLATFORM_NAME` is — a deployment detail, not code — so
 * they follow it rather than earning an API route of their own.
 *
 * `SUPPORT_HOURS` is deliberately unset by default: a support window is a
 * promise, and an unconfigured deployment should make none.
 */
export const SUPPORT_EMAIL =
  import.meta.env.VITE_SUPPORT_EMAIL || 'support@rootp2p.com'
export const SUPPORT_TELEGRAM =
  import.meta.env.VITE_SUPPORT_TELEGRAM || 'https://t.me/Rootp2pofficial'
export const SUPPORT_X =
  import.meta.env.VITE_SUPPORT_X || 'https://x.com/ROOTP2P'
export const SUPPORT_HOURS = import.meta.env.VITE_SUPPORT_HOURS || ''
