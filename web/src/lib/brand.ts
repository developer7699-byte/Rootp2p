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
