# D01 — SDK Architectural Foundation: Preflight and Decisions

- **Phase:** Module 01 / D01 (Preflight and architectural foundation)
- **Specification baseline:** `Cuevia_Web_SDK_DOM_Discovery_Specification_v1.0.docx` (2 January 2027)
- **Date:** 2 January 2027
- **Status:** Complete; D02 not started

## 1. Scope delivered

D01 establishes a zero-runtime-dependency, framework-independent TypeScript SDK foundation with:

- strict type checking and a production build pipeline for npm (ESM and CJS) and browser script-tag (IIFE) distribution;
- modular source layout, linting, formatting, unit testing and Playwright browser smoke testing;
- a load-time-inert bootstrap, a per-document runtime, explicit start/stop/destroy lifecycle and capture disabled by default;
- fail-closed consent gating with an immutable configuration boundary and version constants;
- type-only internal boundaries for the six Module 01 components.

Intentionally not implemented: DOM traversal, candidate selection, grouping, context extraction, live registry, mutation handling, exclusions, on-demand lookup, event construction, transport, backend changes, catalog matching, anonymous identity and domain-specific rules.

## 2. Preflight inventory and compatibility gaps

### 2.1 Target repository

The remote `Ujj-CodeX/Web_SDK_Cuevia` repository at commit `08da658` contained only `README.md` and `LICENSE`. There was no SDK source, packaging, test, build or CI configuration to reuse.

The supplied specification document is now kept under `docs/` as the development baseline.

### 2.2 Existing TypeScript SDK examined

A separate existing implementation was inspected at `behavioural-intelligence/sdk/web-sdk` in the local workspace:

| Existing piece                  | Finding                                                                                                                                                                     | D01 treatment                                                                                                                               |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `BehaviouralIntelligenceClient` | Explicit `track()` event client with batching, retry, Fetch transport, API key and backend `/v1/events:batch` call. No DOM discovery, registry, mutation or page lifecycle. | Not copied. Event construction and transport are outside Module 01 and must not be introduced by discovery.                                 |
| `ConsentGate`                   | Small fail-closed in-memory gate with `granted`, `denied`, `withdrawn`; unknown subjects fail closed.                                                                       | Pattern reused and adapted into `src/policy/consent.ts`: adds `expired` from the platform consent contract and an explicit `unknown` state. |
| `stripBlockedProperties`        | Event-property scrubber based on direct-identifier names.                                                                                                                   | Not copied. It is specific to event properties; DOM discovery needs its own allowlist and exclusion policy in D02/D03.                      |
| SDK packaging/tests             | TypeScript source only, Node test runner, no production bundle, lint, formatting or browser tests.                                                                          | Replaced by the D01 toolchain.                                                                                                              |
| Package identity                | `@behavioural-intelligence/web-sdk`, version `0.1.0`.                                                                                                                       | New package identity `@cuevia/web-sdk`, version `0.1.0`.                                                                                    |

### 2.3 Concrete gaps reported

1. **No reusable discovery implementation exists.** D02–D05 must be built in this repository.
2. **Existing event client defaults to contract schema `"1.0"`.** Event contract v1.1 exists in the platform contracts, but this D01 change does not modify the separate event client or backend. `EVENT_CONTRACT_VERSION` is pinned to `"1.1"` for the future SDK event builder; discovery never emits events.
3. **Existing consent gate lacks `expired`.** The platform consent contract allows `granted`, `denied`, `withdrawn` and `expired`. The new gate uses all four plus `unknown`.
4. **No approved ADR or contract was changed.** Backend, UDA and ADR files were not touched. The spec's proposed AD-08 enrichment seam remains proposed and outside this repository; no catalog coupling was added.
5. **No customer HTML changes are needed.** The browser fixture uses ordinary host markup with no Cuevia-specific attributes.

## 3. Architectural decisions

| Decision                                                                                                       | Rationale                                                                                                                                                 |
| -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Zero runtime dependencies; plain TypeScript plus DOM APIs                                                      | Keeps the browser payload small and avoids framework coupling.                                                                                            |
| Load-time inert bundle; no auto-bootstrap from `data-*` attributes or script load                              | Loading the SDK must not activate tracking. Hosts explicitly call `bootstrap()`. This also avoids mandatory customer HTML edits.                          |
| One runtime per `document` via `WeakMap`; same config is idempotent; different config throws `CONFIG_CONFLICT` | Prevents duplicate lifecycle wiring and avoids silently changing safety settings on repeated initialization. `destroy()` releases the binding.            |
| No-DOM fallback returns an isolated runtime and `start()` reports `no_document`                                | Safe for SSR and non-browser evaluation without throwing at import or bootstrap.                                                                          |
| Lifecycle states `idle → started → stopped → destroyed`                                                        | Gives D02–D05 one place to attach and clean up discovery. `stopped` is restartable; `destroyed` is terminal.                                              |
| `start()` requires explicit capture opt-in, granted consent and a document                                     | Fails closed on every missing prerequisite. Repeated `start()` is idempotent.                                                                             |
| No discovery engine in D01; `capture.active` stays `false`                                                     | Honest status: a started lifecycle is not the same as active behavioural capture. D02+ can flip this only when a scanner and observers are attached.      |
| Consent withdrawal/denial/expiry stops a started runtime; granting never auto-starts                           | Teardown is immediate. Re-enabling requires a fresh grant and an explicit `start()`.                                                                      |
| Config is validated against an allowlist and deeply frozen                                                     | A misspelt safety option fails loudly instead of silently defaulting. Only `capture.enabled` exists; backend, identity and catalog settings are excluded. |
| D01 policy checks consent only, at every policy phase                                                          | Establishes the shared gate now. Exclusions, sensitive subtrees, URL validation and input-value rules are deliberately D02 work.                          |
| Internal discovery boundaries are type-only contracts; no placeholder scanner/observer is instantiated         | Prevents accidental behavioural capture before valid consent and avoids overbuilding.                                                                     |
| `SDK_VERSION` is tested against `package.json`; `EVENT_CONTRACT_VERSION` is pinned to `"1.1"`                  | Prevents version drift without changing the public event contract.                                                                                        |
| Browser global is `window.Cuevia`; ESM/CJS use named exports                                                   | Script-tag and npm consumers get the same API without a default-export wrapper.                                                                           |

### 3.1 Internal boundaries defined

| Boundary                        | Contract surface                                                                                                                      |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| DOM Scanner                     | `scan(request)` yields bounded `ScanBatch` results, accepts `ScanLimits` and optional `AbortSignal`, reports `truncated`              |
| Candidate Selector and Grouping | `select(elements)` returns `Candidate` records with evidence; `group(candidates)` attaches nearest meaningful parent                  |
| Structural Context Extractor    | `extract(request)` returns allowlisted `StructuralContext` or `null`; receives the shared `PrivacyPolicy`                             |
| Live Element Registry           | `discover`, read-only `lookup`, `subscribe` with `onRegistered`/`onUpdated`/`onRemoved`, `resetPage`, `stop`; records omit live nodes |
| Mutation Handler                | `start(scope: Document)` once, `stop()` disconnects and cancels work                                                                  |
| Consent and Privacy Policy      | `isCaptureAllowed()`, `evaluate({ phase, node?, scope? })`; deny by default                                                           |

`DiscoveryComponents` in `src/discovery/index.ts` is the composition boundary. It is not constructed or started in D01.

## 4. Tooling decisions

| Area          | Tool                            | Decision                                                                                                                                                                                             |
| ------------- | ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Language      | TypeScript 6.0.3                | `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax`, unused checks. TypeScript was pinned below 7 because `typescript-eslint` 8.79 declares support `<6.1.0`. |
| Build         | tsup 9                          | One config emits ESM, CJS, minified IIFE and declarations using esbuild. `platform: "neutral"`, target ES2020.                                                                                       |
| Lint          | ESLint 10 + typescript-eslint 8 | Type-aware recommended rules; JS config files linted separately.                                                                                                                                     |
| Format        | Prettier 3                      | Shared config; `format:check` is part of `verify`.                                                                                                                                                   |
| Unit tests    | Vitest 5 + jsdom 31             | jsdom validates browser-document behaviour without a browser; 41 tests.                                                                                                                              |
| Browser tests | Playwright 1.66 (Chromium)      | Loads the built production IIFE from a static fixture; no dev server or framework.                                                                                                                   |
| Node baseline | Node 22.18+                     | Required by the selected toolchain; `.nvmrc` pins `22`.                                                                                                                                              |

The `iife` bundle is minified together with ESM/CJS; declarations and source maps are emitted unminified. This keeps the build to one tool invocation without a second bundler or minifier.

## 5. Versioning

- Package and runtime version: `0.1.0`.
- Public event contract: `1.1` unchanged; the additive v1.1 `context` object remains the platform contract.
- Discovery records and lifecycle notifications are SDK-internal and are not events.
- Changes to the event contract, backend ingestion or catalog interpretation require their own approval; D01 does not alter them.

## 6. Known risks and unresolved integration dependencies

| Item                                                                         | Impact                                                                                                                                   | Owner / phase                  |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| D02 exclusion policy is not implemented                                      | Only consent gating exists; sensitive subtrees, input values, URLs and disallowed scopes are not yet filtered because no discovery runs. | D02                            |
| Consent source is host-driven and in-memory                                  | No CMP integration, purpose/version binding, persistence, expiry scheduling or cross-tab synchronisation exists yet.                     | Host integration / later phase |
| Consent scope is fixed to a single site scope (`"site"`)                     | Per-purpose or per-subject scopes are not configurable in D01. Revisit when the consent integration contract is fixed.                   | D02+ / integration             |
| Scan limits, batch sizes and retention budgets are unbenchmarked             | Interfaces exist, but no measurable defaults are claimed.                                                                                | D06                            |
| Browser coverage is Chromium-only in D01                                     | Firefox/WebKit/Safari behaviour is not yet verified.                                                                                     | D06                            |
| IIFE global name collision                                                   | Two different SDK versions on one page share `window.Cuevia`; there is no version negotiation.                                           | Integration / release          |
| Existing event capture client is separate and still defaults to schema `1.0` | No end-to-end event path is wired from this SDK; the future event builder must bind to v1.1 explicitly.                                  | Event/transport integration    |
| No CI workflow or npm publication configured                                 | Verification is local only; package publishing credentials, provenance and CDN release process remain open.                              | Release engineering            |
| Closed Shadow DOM, cross-origin iframe internals and canvas objects          | Not guaranteed discoverable, as stated in the specification.                                                                             | Product limitation             |

## 7. D02 readiness

D02 can begin once this foundation is approved:

- `src/policy/privacy-policy.ts` provides the shared fail-closed gate to extend with exclusion-first rules.
- `src/discovery/scanner.ts` defines bounded, cancellable scan batches.
- `CueviaRuntime.start()` and `stop()` are the single attachment/cleanup points for the D02 scanner and policy wiring.
- Configuration validation is ready for additive D02 options under strict allowlisting.
- Unit, build, lint, format and Chromium smoke commands are in place in `npm run verify`.

D02 must not treat `state === "started"` or `capture.eligible === true` as proof that capture is active; it must explicitly attach the discovery engine and only then report activity.

## 8. Verification

Run from the repository root:

```bash
npm run typecheck
npm run lint
npm run format:check
npm run build
npm run test:unit
npm run test:browser
```

The browser smoke proof checks, before and after SDK interactions, that the page observes zero network requests beyond the fixture and bundle, zero `MutationObserver` constructions, zero event listeners added, zero storage writes, zero cookie writes and zero page errors.
