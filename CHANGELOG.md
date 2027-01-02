# Changelog

All notable changes to the Cuevia Universal Web SDK are recorded here. The package is pre-1.0; internal APIs may change between minor versions. The public event contract has its own versioning process.

## [0.1.0] - 2027-01-02

### Added

- Module 01 / D01 SDK architectural foundation.
- Zero-runtime-dependency TypeScript runtime with load-time-inert `bootstrap()`, per-document `getRuntime()`, and `idle` / `started` / `stopped` / `destroyed` lifecycle.
- Capture disabled by default; `start()` requires explicit opt-in, granted consent and a document.
- Fail-closed in-memory `ConsentGate` with `granted`, `denied`, `withdrawn`, `expired` and `unknown` states, plus consent-only `ConsentPrivacyPolicy`.
- Strict, frozen configuration boundary and `CueviaError` codes.
- `SDK_VERSION` and `EVENT_CONTRACT_VERSION` (`1.1`) constants.
- Type-only internal boundaries for DOM Scanner, Candidate Selector and Grouping, Structural Context Extractor, Live Element Registry, Mutation Handler and Privacy Policy.
- ESM, CJS, minified IIFE (`window.Cuevia`) and declaration builds with source maps.
- Vitest/jsdom unit suite, Playwright Chromium smoke suite, ESLint, Prettier, EditorConfig and npm scripts.
