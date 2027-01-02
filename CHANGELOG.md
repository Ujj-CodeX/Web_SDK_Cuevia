# Changelog

All notable changes to the Cuevia Universal Web SDK are recorded here. The package is pre-1.0; internal APIs may change between minor versions. The public event contract has its own versioning process.

## [Unreleased]

### Added

- Module 01 / D02 consent, privacy policy and DOM scanner.
- Exclusion-first `ConsentPrivacyPolicy`: consent is checked before DOM reads, then excluded elements and subtrees are rejected with a new `excluded_element` reason.
- `src/policy/exclusions.ts`: excluded tags, form-value controls, `hidden` / `inert` / `aria-hidden` / `contenteditable` attributes and optional `data-cuevia-exclude` subtrees, with ancestor and open-shadow-host checks.
- `BoundedDomScanner` (`src/discovery/dom-scanner.ts`): policy-linked, document-order, O(depth)-memory DFS; bounded batches (`SCAN_BATCH_SIZE = 100`); `maxElements` / `maxDepth` limits; `truncated` reporting; `AbortSignal` and consent-withdrawal cancellation; safe unsupported-root fallback.
- Unit suite expanded from 41 to 110 tests across 8 files.
- Module 01 / D03 candidate rules.
- `StructuralCandidateSelector`: policy-linked, frozen evidence-backed selection for native interactive controls, media, semantic content regions and permitted ARIA roles; deduplicates elements and preserves input order.
- `StructuralCandidateGrouper`: attaches each candidate to its nearest selected `content_region` ancestor, skipping non-candidate wrappers and crossing open shadow hosts without dropping actionable descendants.
- `SafeStructuralContextExtractor` and extraction scope allowlist: policy-gated minimal context and reference hints (`id`, same-origin sanitized `href`, `data-testid`) with `validated` / `uncertain` / `unknown` fallback.
- `ConsentPrivacyPolicy` adds `disallowed_scope` and `ALLOWED_EXTRACTION_SCOPES`; `parentElementOf` is exported from exclusions for shared shadow-host ancestor traversal.
- Unit suite expanded from 110 to 170 tests across 11 files.
- Module 01 / D04 live element registry.
- `LiveDomRegistry` (`src/discovery/live-registry.ts`): opaque monotonic runtime IDs, frozen records without live DOM nodes, WeakMap node lookup, `discover` register/update with `presentationRevision` on context changes, page-instance replacement, `lookup`, `subscribe` / unsubscribe, `resetPage`, `stop`, bounded `maxEntries` with oldest-entry eviction, observer error isolation and implementation-level `remove(target)`.
- Unit suite expanded from 170 to 191 tests across 12 files.
- Module 01 / D05 mutation handling, on-demand discovery and runtime wiring.
- `DiscoveryPipeline` (`src/discovery/discovery-pipeline.ts`): scanner → selector → grouper → context extractor → registry composition, streamed batches, cross-batch parent resolution, `discoverTarget()` bounded ancestry on-demand discovery, and provisional default limits.
- `DomMutationHandler` (`src/discovery/dom-mutation-handler.ts`): single observing `MutationObserver` per session, microtask-coalesced bounded pending roots (`maxPendingRoots = 200`) with `onOverflow`, subtree reconciliation, move/remove/exclusion/non-candidate cleanup, and abort-on-stop.
- `CueviaRuntime`: `start()` attaches discovery and mutation observation (initial scan queued after observer attach), `capture.active` reflects actual attachment, `stop()`/consent withdrawal/`destroy()` tear down observers, scans and registry state, and `discoverTarget(target)` exposes deduplicated on-demand discovery.
- Unit suite expanded from 191 to 221 tests across 14 files; Playwright smoke expectations updated for active discovery and expected observer sessions.
- Module 01 / D06 verification.
- Acceptance matrix tests (`tests/unit/acceptance.test.ts`) covering DOM-T01–DOM-T14 in jsdom.
- Browser acceptance fixture and Chromium tests (`tests/browser/fixtures/acceptance.html`, `tests/browser/acceptance.spec.ts`).
- Deterministic resource-budget tests (`tests/unit/resource-budgets.test.ts`) and jsdom benchmark harness (`tests/unit/benchmark.test.ts`).
- Verification report (`docs/D06-verification-report.md`) with acceptance outcomes, measured benchmarks, limitations and contract gaps.
- Unit suite expanded from 221 to 240 tests across 17 files; Playwright suite expanded to 7 tests (2 smoke + 5 acceptance).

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
