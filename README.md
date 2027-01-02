# Cuevia Universal Web SDK

Framework-independent TypeScript SDK for Cuevia DOM Discovery. Module 01 (D01–D06) implements the complete DOM Discovery runtime: fail-closed consent, exclusion-first policy, bounded scanner, candidate selection and grouping, safe context extraction, live registry, coalesced mutation reconciliation, on-demand discovery, runtime lifecycle wiring and verification.

> **Module 01 scope:** DOM Discovery is wired into `CueviaRuntime.start()/stop()`. While started with consent and `capture.enabled: true`, discovery attaches, `capture.active` is `true`, and a `MutationObserver` reconciles changed subtrees. Capture is still disabled by default, loading the SDK activates nothing, and transport, catalog matching, backend integration, anonymous identity and exposure intelligence remain outside Module 01.

## Status

| Item                  | Value                                                                         |
| --------------------- | ----------------------------------------------------------------------------- |
| Phase                 | D06 — Verification (Module 01 DOM Discovery complete)                         |
| Package               | `@cuevia/web-sdk`                                                             |
| SDK version           | `0.1.0`                                                                       |
| Public event contract | `1.1` (unchanged; discovery emits no events)                                  |
| Runtime dependencies  | none                                                                          |
| Browser global        | `Cuevia`                                                                      |
| TypeScript            | strict, including `exactOptionalPropertyTypes` and `noUncheckedIndexedAccess` |

See [docs/D06-verification-report.md](docs/D06-verification-report.md) for the D06 acceptance matrix (DOM-T01–DOM-T14), resource budgets, benchmark measurements, known limitations and completion summary. Phase records: [docs/D05-mutation-and-on-demand.md](docs/D05-mutation-and-on-demand.md), [docs/D04-live-registry.md](docs/D04-live-registry.md), [docs/D03-candidate-rules.md](docs/D03-candidate-rules.md), [docs/D02-policy-and-scanner.md](docs/D02-policy-and-scanner.md) and [docs/D01-architecture-and-preflight.md](docs/D01-architecture-and-preflight.md).

## Install

```bash
npm install @cuevia/web-sdk
```

```ts
import { bootstrap } from "@cuevia/web-sdk";

const runtime = bootstrap(); // capture is disabled by default
runtime.start(); // { started: false, reason: "capture_disabled" }
```

Browser script tag (the bundle writes only `window.Cuevia`; it does not start the SDK):

```html
<script src="https://cdn.example.com/cuevia/cuevia.iife.min.js"></script>
<script>
  const runtime = window.Cuevia.bootstrap({ capture: { enabled: true } });

  runtime.start(); // { started: false, reason: "consent_required" }

  runtime.setConsent("granted");
  runtime.start(); // attaches discovery + mutation observer; capture.active is true

  runtime.discoverTarget(document.querySelector("button")); // on-demand discovery
  runtime.stop(); // disconnects observer, cancels work, clears registry
  runtime.destroy();
</script>
```

## Safety model

- **Load-time inert.** Loading either bundle creates no runtime, reads no DOM, adds no listeners, creates no `MutationObserver`, writes no storage or cookies and makes no network requests.
- **Capture off by default.** `capture.enabled` must be explicitly set to `true`. Omitted or `false` means `start()` always returns `capture_disabled`, even after consent is granted.
- **Consent fails closed.** Unknown, denied, withdrawn and expired consent never allow discovery. Granting consent does not auto-start the runtime; the host must call `start()`.
- **Withdrawal stops the runtime.** Setting consent to `denied`, `withdrawn` or `expired` stops a started runtime immediately. Starting again requires a new explicit grant and `start()`.
- **Discovery only after explicit `start()`.** With `capture.enabled: true` and granted consent, `start()` attaches scanner, selector, grouper, extractor, registry and a `MutationObserver`, and `capture.active` becomes `true`. Loading the bundle and `bootstrap()` remain inert.
- **Stop and withdrawal tear down completely.** `stop()`, non-granted consent, `destroy()` disconnect the observer, abort queued/in-flight scans and clear registry records with `onRemoved` notifications.
- **Bounded registry and mutation state.** Registry records omit live DOM nodes, use opaque runtime-local IDs, and live in a bounded index (`maxEntries`). Mutation roots are coalesced with a bounded pending queue (`maxPendingRoots`, default 200); overflow is reported through `onOverflow` instead of silently dropping coverage.
- **Consent is checked before DOM reads.** The policy and scanner consult consent before reading any element, and excluded subtrees are pruned before any phase rule runs.
- **Exclusion-first content rules.** Scripts, styles, document plumbing, form value controls, hidden/inert/aria-hidden/editable elements and opted-out subtrees are never captured. Hosts can optionally mark a sensitive subtree with `data-cuevia-exclude` (presence is enough; descendants inherit exclusion; no customer HTML change is required otherwise).
- **Configuration is immutable and strict.** Unknown keys and invalid types throw `CueviaError` with code `INVALID_CONFIG`. Re-bootstrapping a document with a different configuration throws `CONFIG_CONFLICT` instead of silently changing safety settings.

## Runtime API

```ts
import { bootstrap, getRuntime } from "@cuevia/web-sdk";

const runtime = bootstrap({
  capture: { enabled: false }, // default
});

runtime.state; // "idle" | "started" | "stopped" | "destroyed"
runtime.getStatus();
// {
//   state: "idle",
//   sdkVersion: "0.1.0",
//   eventContractVersion: "1.1",
//   capture: { enabled: false, consent: "unknown", eligible: false, active: false }
// }

runtime.setConsent("granted"); // "granted" | "denied" | "withdrawn" | "expired"
runtime.start(); // attaches discovery + observer; StartResult
runtime.discoverTarget(target); // Promise<ElementRecord | null> — on-demand discovery
runtime.stop(); // idempotent, restartable; disconnects, cancels, clears registry
runtime.destroy(); // terminal; clears consent and releases the document binding

getRuntime(); // the runtime bound to the current document, if any
```

`bootstrap()` returns one runtime per browser `document`. Repeated calls with the same resolved configuration return the same object. `destroy()` releases the binding so a later call creates a fresh runtime. Without a DOM (SSR or Node), each call returns an isolated runtime that reports `{ started: false, reason: "no_document" }`. `runtime.discoverTarget(target)` returns `null` unless the runtime is started and the target or a bounded ancestor chain yields a permitted candidate; concurrent lookups for the same target share one operation and the same frozen record.

### Configuration

```ts
interface CueviaConfig {
  capture?: {
    enabled?: boolean; // default: false
  };
}
```

Only the keys above are accepted. API keys, backend URLs, catalog settings, identity options and customer markup hooks are intentionally absent from Module 01.

## Internal component boundaries

D05 implements all six Module 01 DOM Discovery components and wires them into the runtime. Component implementations stay internal; `CueviaRuntime` exposes only the lifecycle API plus `discoverTarget()` for on-demand discovery.

| Component                       | File                                                                                                                                                                                                                                                                         | Boundary                                                                                                                                                                                                                                                                                                                   |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DOM Scanner                     | [src/discovery/scanner.ts](src/discovery/scanner.ts), [src/discovery/dom-scanner.ts](src/discovery/dom-scanner.ts)                                                                                                                                                           | `BoundedDomScanner(policy)` implements `scan(request)`: lazy depth-first, document-order batches; requires consent; prunes excluded subtrees; respects `maxElements`, `maxDepth`, `AbortSignal`; reports `truncated`; no layout reads or DOM serialization                                                                 |
| Candidate Selector and Grouping | [src/discovery/candidate-selector.ts](src/discovery/candidate-selector.ts), [src/discovery/structural-candidate-selector.ts](src/discovery/structural-candidate-selector.ts), [src/discovery/structural-candidate-grouper.ts](src/discovery/structural-candidate-grouper.ts) | `StructuralCandidateSelector(policy).select(elements)` returns frozen evidence-backed structural candidates without business semantics; `StructuralCandidateGrouper.group(candidates)` attaches the nearest selected `content_region` parent and keeps actionable descendants separate                                     |
| Structural Context Extractor    | [src/discovery/context-extractor.ts](src/discovery/context-extractor.ts), [src/discovery/structural-context-extractor.ts](src/discovery/structural-context-extractor.ts)                                                                                                     | `SafeStructuralContextExtractor.extract(request)` consults policy and returns frozen `{ candidateKind, tagName, referenceHint }`; allowlisted scopes only (`id`, `href`, `data-testid`); unsafe or ambiguous hints become `unknown`, missing attributes yield `null`                                                       |
| Live Element Registry           | [src/discovery/registry.ts](src/discovery/registry.ts), [src/discovery/live-registry.ts](src/discovery/live-registry.ts)                                                                                                                                                     | `LiveDomRegistry`: `discover` registers or updates frozen records (revision bumps on context change), read-only `lookup`, `subscribe` with `onRegistered` / `onUpdated` / `onRemoved`, `resetPage`, `stop`; opaque runtime IDs, WeakMap node lookup, bounded `maxEntries` index, plus implementation-only `remove(target)` |
| Mutation Handler and Lifecycle  | [src/discovery/mutation-handler.ts](src/discovery/mutation-handler.ts), [src/discovery/dom-mutation-handler.ts](src/discovery/dom-mutation-handler.ts)                                                                                                                       | `DomMutationHandler`: `start(scope)` attaches one `MutationObserver`; coalesces added/removed/attribute changes into bounded pending sets; reconciles affected subtrees through `DiscoveryPipeline`; removes detached/excluded/non-candidate records; `stop()` disconnects, aborts scans and cancels queued work           |
| Consent and Privacy Policy      | [src/policy/privacy-policy.ts](src/policy/privacy-policy.ts), [src/policy/exclusions.ts](src/policy/exclusions.ts)                                                                                                                                                           | `isCaptureAllowed()` and `evaluate(request)` — consent checked first, then exclusion-first node/subtree rejection (`excluded_element`) and extraction scope allowlisting (`disallowed_scope`); consulted before discovery, extraction, registration and observer handoff                                                   |

D05 wires the pipeline and mutation handler into `CueviaRuntime`: `start()` attaches discovery and the observer, `stop()`/consent withdrawal tears everything down, and `discoverTarget()` performs on-demand discovery. Internal component implementations are not exported from the package entry point; the runtime class surface gains only `discoverTarget()`.

### D02 exclusion rules

- Excluded tags and their subtrees: `base`, `datalist`, `head`, `input`, `link`, `meta`, `noscript`, `optgroup`, `option`, `output`, `script`, `select`, `style`, `template`, `textarea`, `title`.
- Excluded attributes: `hidden`, `inert`, `aria-hidden="true"`, `contenteditable` (any value except `"false"`), and optional `data-cuevia-exclude` (presence-based).
- Ancestor exclusion applies, including across an open shadow host boundary.
- CSS-only hiding is not evaluated (no layout/style reads in D02); mark sensitive subtrees with `data-cuevia-exclude`.

### D03 candidate and reference rules

- **Selection precedence (one candidate per node):** navigable `a[href]` (`interactive`, evidence `native-link` + `navigable-href`) → `button` (`interactive`) → `details` / `summary` (`interactive`, `native-disclosure`) → `audio` / `img` / `picture` / `video` (`media`) → `main` / `article` / `section` (`content_region`) → permitted ARIA roles (`custom_control`). Non-navigable links (`#` only, empty, `javascript:`, `data:`, `vbscript:`) and everything else are skipped.
- **Evidence comes only from structure:** tags, permitted roles and link navigability. Text content, class names, form values, layout and business categories are never read.
- **Grouping:** each candidate's parent is the nearest ancestor candidate of kind `content_region` in the same `group()` call; non-candidate wrappers are skipped, open shadow hosts are crossed, and actionable / custom-control / media candidates stay as their own entries.
- **Reference hints (allowlisted scopes `id`, `href`, `data-testid`):**
  - `id`: safe identifier pattern (`[A-Za-z][A-Za-z0-9_-]{0,63}`), no PII markers (`@`, UUID, 7+ digit run), unique within the element's root → `validated`.
  - `href` (on `<a>` only): same-origin http(s), reduced to pathname (query/fragment dropped), max 256 chars, no PII markers in raw or decoded path → `validated`.
  - `data-testid`: allowlisted data attribute, same identifier checks → `uncertain`.
  - Attribute present but unsafe or ambiguous → `{ source: "unknown", value: null, uncertainty: "unknown" }`; no reference attribute → `referenceHint: null`.

### D04 registry behavior

- **Opaque ids:** `runtimeElementId` is runtime-local and monotonic (`el_1`, `el_2`, ...); it is never a DOM id and is not reused after `stop()`.
- **Discover/update:** same element + same page with unchanged fields returns the same frozen record without notification. A change to `candidateKind`, `parentCandidateId` (reparent/pure move) or `referenceHint` increments `presentationRevision`, sets `lifecycleState: "updated"` and emits `onUpdated`.
- **Page change:** the same node with a different `pageInstanceId` removes the old record (`onRemoved`) and registers a new record with a new runtime id (`onRegistered`).
- **Lookup:** read-only; unknown elements return `null`. Detached elements remain until explicit `remove()`, `resetPage()` or `stop()`.
- **Observers:** `subscribe(observer)` returns an unsubscribe function; duplicate subscriptions unsubscribe independently; observer exceptions are isolated.
- **Teardown and bounds:** `resetPage(pageInstanceId)` clears only that page; `stop()` clears records and subscriptions after notifying `onRemoved`; the enumerable index is bounded by `maxEntries` (default `MAX_REGISTRY_ENTRIES = 5000`) and evicts the oldest entry with an `onRemoved` notification.

### D05 mutation, on-demand and runtime behavior

- **Runtime wiring:** on successful `start()`, a session is created with `pageInstanceId` = `page-N`. The mutation observer starts before the bounded initial scan of the document, so changes during the scan are queued and reconciled. `capture.active` is `true` only while `state === "started"` and a session is attached. Restarting after `stop()` creates a new page instance while the registry remains monotonic (`el_1`, `el_2`, ...).
- **Teardown:** `stop()`, consent withdrawal (`denied` / `withdrawn` / `expired`) and `destroy()` disconnect the observer, abort queued/in-flight scans and stop the registry (records cleared, `onRemoved` notified).
- **Mutation reconciliation:** observed attributes are `id`, `href`, `role`, `data-testid`, `hidden`, `inert`, `aria-hidden`, `contenteditable` and `data-cuevia-exclude`. Changes are coalesced per microtask with containment filtering (`coalesceRoots`); pending roots are bounded by `maxPendingRoots` (default 200) with `onOverflow(droppedRoots)`. Removed-but-connected nodes are treated as moves (no duplicate record; parent/version updated). Removed detached subtrees lose their records; new exclusions remove subtree records; removing an exclusion re-discovers the subtree; attributes that remove candidacy (for example non-navigable `href`) remove the record.
- **On-demand discovery:** `runtime.discoverTarget(target)` returns `null` when not started, when consent is missing, when the target is disconnected or when the target is not a permitted candidate. If registered on the same page it returns the existing record; otherwise it inspects the target plus up to `DEFAULT_ON_DEMAND_ANCESTRY_DEPTH = 4` ancestors (no subtree scan) and registers eligible candidates along that chain. Concurrent lookups for the same target share one promise and resolve to the same frozen record.

## Known limitations

- Open Shadow DOM is not auto-traversed by the scanner; passing a `ShadowRoot` as the scan root works, and policy/grouping ancestor checks cross the host boundary.
- Unsupported scan roots fail safe with an empty completed batch; `ScanBatch` has no dedicated unsupported-scope field yet.
- Page-level URL/scope allowlists are not defined or configurable yet.
- Candidate selection is structural only: generic non-semantic wrappers and repeated content containers beyond semantic `main` / `article` / `section` regions are not selected as candidates.
- Grouping parents are restricted to selected `content_region` candidates in the same call; interactive, custom-control and media candidates are never parents, and a region candidate outside the supplied list yields `parent: null`.
- Reference-hint validation is conservative: `href` must be same-origin http(s) and is reduced to its pathname; paths or identifiers containing `@`, UUIDs or 7+ digit runs are treated as unsafe (possible false positives for numeric product IDs).
- Only `data-testid` is allowlisted as a `data_attribute` hint; the extraction scope allowlist (`id`, `href`, `data-testid`) applies globally.
- `SCAN_BATCH_SIZE` (100), scan limits, `MAX_REGISTRY_ENTRIES` (5000), `MAX_PENDING_MUTATION_ROOTS` (200), `DEFAULT_DISCOVERY_LIMITS` and `DEFAULT_ON_DEMAND_ANCESTRY_DEPTH` (4) are provisional until D06 benchmarks.
- The D01 `LiveElementRegistry` interface has no per-node `remove`; `LiveDomRegistry.remove(target)` is an implementation method used by the D05 mutation handler and still needs a contract decision.
- `pageInstanceId` is generated per runtime start (`page-1`, `page-2`, ...); there is no SPA route detection or public `resetPage()` trigger yet.
- Mutation handling observes only the allowlisted attributes above and ignores `characterData`; text/value changes are not captured because discovery never reads them.
- The mutation queue overflow callback (`onOverflow`) is internal and not surfaced through runtime status.
- On-demand discovery inspects only the target and a bounded ancestor chain (4 levels by default); it does not scan the target's subtree.
- The initial scan runs asynchronously in the background after `start()`; there is no public completion promise and `capture.active` reflects attachment, not scan completion.
- `parentCandidateId` is stored as supplied and not validated against currently registered records.
- No public registry enumeration/subscription API exists yet; browser acceptance uses `discoverTarget()` plus side-effect probes. Downstream observation modules will need an approved read/notify surface.
- Real-page benchmark calibration and Firefox/WebKit validation remain open; D06 benchmarks use synthetic jsdom fixtures and browser coverage is Chromium-only.

## Versioning

- `SDK_VERSION` is kept equal to `package.json` by a unit test and is intended for the existing `context.sdk_version` field in event contract v1.1.
- `EVENT_CONTRACT_VERSION` is pinned to `"1.1"`. DOM Discovery produces internal records and lifecycle notifications, never analytics events.
- The package is pre-1.0: minor versions may change internals, but the public event contract is only changed through its own approved process.

## Build outputs

| Output                       | Purpose                                            |
| ---------------------------- | -------------------------------------------------- |
| `dist/cuevia.js` + `.d.ts`   | ESM for npm and bundlers                           |
| `dist/cuevia.cjs` + `.d.cts` | CommonJS for npm consumers                         |
| `dist/cuevia.iife.min.js`    | Browser script-tag bundle exposing `window.Cuevia` |
| `dist/*.map`                 | Source maps                                        |

All JavaScript outputs are minified production builds targeting ES2020.

## Development

Requires Node 22.18 or newer (Node 22.23.5 was used for D01).

```bash
npm install
npx playwright install chromium
npm run verify
```

Individual commands:

```bash
npm run typecheck     # tsc --noEmit
npm run lint          # ESLint with type-aware TypeScript rules
npm run format:check  # Prettier check
npm run build         # ESM, CJS, IIFE and declarations
npm run test:unit     # Vitest + jsdom
npm run test:browser  # builds, serves fixtures and runs Playwright smoke tests
npm test              # unit + browser tests
```

The browser smoke test loads the production IIFE in Chromium and proves that loading it creates no runtime and causes no network, observer, listener, storage or cookie activity. It then exercises default-disabled capture, consent gating, start/stop, withdrawal, destroy and re-bootstrap; starting discovery constructs the expected `MutationObserver` sessions (2 across the two starts) while keeping network, listener, storage and cookie counters at zero.

The browser acceptance suite (`tests/browser/acceptance.spec.ts` with `tests/browser/fixtures/acceptance.html`) adds 5 Chromium tests covering consent gating, static discovery, dynamic rendering and recycling, SPA-style rendering/restart, on-demand concurrency/ambiguity and teardown observers. D06 adds deterministic resource-budget tests and a reproducible jsdom benchmark (`tests/unit/benchmark.test.ts`); see [docs/D06-verification-report.md](docs/D06-verification-report.md) for the acceptance matrix and measured numbers.
