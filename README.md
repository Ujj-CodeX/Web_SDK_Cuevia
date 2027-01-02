# Cuevia Universal Web SDK

Framework-independent TypeScript SDK for Cuevia DOM Discovery. Phase D04 provides the runtime foundation, fail-closed consent boundary, exclusion-first privacy policy, bounded DOM scanner, structural candidate selection and grouping, allowlisted context extraction with safe reference hints, and a bounded live element registry.

> **D04 scope:** exclusion-first policy, bounded DOM scanner, structural candidate selection and grouping, allowlisted context extraction and live element registry are implemented as internal components. Mutation handling, on-demand discovery, runtime discovery wiring, transport, catalog matching, backend integration and anonymous identity are not implemented yet. Capture is disabled by default, `capture.active` remains `false`, and loading the SDK activates nothing.

## Status

| Item                  | Value                                                                         |
| --------------------- | ----------------------------------------------------------------------------- |
| Phase                 | D04 — Live Element Registry                                                   |
| Package               | `@cuevia/web-sdk`                                                             |
| SDK version           | `0.1.0`                                                                       |
| Public event contract | `1.1` (unchanged; discovery emits no events)                                  |
| Runtime dependencies  | none                                                                          |
| Browser global        | `Cuevia`                                                                      |
| TypeScript            | strict, including `exactOptionalPropertyTypes` and `noUncheckedIndexedAccess` |

See [docs/D04-live-registry.md](docs/D04-live-registry.md) for the D04 registry decisions, limitations and verification results. Earlier records: [docs/D03-candidate-rules.md](docs/D03-candidate-rules.md), [docs/D02-policy-and-scanner.md](docs/D02-policy-and-scanner.md) and [docs/D01-architecture-and-preflight.md](docs/D01-architecture-and-preflight.md).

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
  runtime.start(); // D04: enters "started" lifecycle only; discovery is not runtime-wired yet

  runtime.stop();
  runtime.destroy();
</script>
```

## Safety model

- **Load-time inert.** Loading either bundle creates no runtime, reads no DOM, adds no listeners, creates no `MutationObserver`, writes no storage or cookies and makes no network requests.
- **Capture off by default.** `capture.enabled` must be explicitly set to `true`. Omitted or `false` means `start()` always returns `capture_disabled`, even after consent is granted.
- **Consent fails closed.** Unknown, denied, withdrawn and expired consent never allow discovery. Granting consent does not auto-start the runtime; the host must call `start()`.
- **Withdrawal stops the runtime.** Setting consent to `denied`, `withdrawn` or `expired` stops a started runtime immediately. Starting again requires a new explicit grant and `start()`.
- **No runtime discovery yet (D04).** Even when started, `getStatus().capture.active` is `false`. Scanner, selector, grouper, extractor and registry exist as policy-linked internal components but are not attached to the runtime; mutation handler, on-demand discovery and transport do not exist yet.
- **Bounded registry state.** Registry records omit live DOM nodes, use opaque runtime-local IDs, and are held in a bounded enumerable index (`maxEntries`); explicit `remove()`, `resetPage()` and `stop()` clear records and notify `onRemoved`.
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
runtime.start(); // StartResult
runtime.stop(); // idempotent, restartable
runtime.destroy(); // terminal; clears consent and releases the document binding

getRuntime(); // the runtime bound to the current document, if any
```

`bootstrap()` returns one runtime per browser `document`. Repeated calls with the same resolved configuration return the same object. `destroy()` releases the binding so a later call creates a fresh runtime. Without a DOM (SSR or Node), each call returns an isolated runtime that reports `{ started: false, reason: "no_document" }`.

### Configuration

```ts
interface CueviaConfig {
  capture?: {
    enabled?: boolean; // default: false
  };
}
```

Only the keys above are accepted. API keys, backend URLs, catalog settings, identity options and customer markup hooks are intentionally absent from D04.

## Internal component boundaries

D04 implements the privacy policy, DOM scanner, structural candidate selection and grouping, structural context extractor and live element registry behind these interfaces. Mutation handler stays a contract only until D05; none are exported as functional runtime components yet.

| Component                       | File                                                                                                                                                                                                                                                                         | Boundary                                                                                                                                                                                                                                                                                                                   |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DOM Scanner                     | [src/discovery/scanner.ts](src/discovery/scanner.ts), [src/discovery/dom-scanner.ts](src/discovery/dom-scanner.ts)                                                                                                                                                           | `BoundedDomScanner(policy)` implements `scan(request)`: lazy depth-first, document-order batches; requires consent; prunes excluded subtrees; respects `maxElements`, `maxDepth`, `AbortSignal`; reports `truncated`; no layout reads or DOM serialization                                                                 |
| Candidate Selector and Grouping | [src/discovery/candidate-selector.ts](src/discovery/candidate-selector.ts), [src/discovery/structural-candidate-selector.ts](src/discovery/structural-candidate-selector.ts), [src/discovery/structural-candidate-grouper.ts](src/discovery/structural-candidate-grouper.ts) | `StructuralCandidateSelector(policy).select(elements)` returns frozen evidence-backed structural candidates without business semantics; `StructuralCandidateGrouper.group(candidates)` attaches the nearest selected `content_region` parent and keeps actionable descendants separate                                     |
| Structural Context Extractor    | [src/discovery/context-extractor.ts](src/discovery/context-extractor.ts), [src/discovery/structural-context-extractor.ts](src/discovery/structural-context-extractor.ts)                                                                                                     | `SafeStructuralContextExtractor.extract(request)` consults policy and returns frozen `{ candidateKind, tagName, referenceHint }`; allowlisted scopes only (`id`, `href`, `data-testid`); unsafe or ambiguous hints become `unknown`, missing attributes yield `null`                                                       |
| Live Element Registry           | [src/discovery/registry.ts](src/discovery/registry.ts), [src/discovery/live-registry.ts](src/discovery/live-registry.ts)                                                                                                                                                     | `LiveDomRegistry`: `discover` registers or updates frozen records (revision bumps on context change), read-only `lookup`, `subscribe` with `onRegistered` / `onUpdated` / `onRemoved`, `resetPage`, `stop`; opaque runtime IDs, WeakMap node lookup, bounded `maxEntries` index, plus implementation-only `remove(target)` |
| Mutation Handler and Lifecycle  | [src/discovery/mutation-handler.ts](src/discovery/mutation-handler.ts)                                                                                                                                                                                                       | `start(scope)` attaches once; `stop()` disconnects and cancels queued work                                                                                                                                                                                                                                                 |
| Consent and Privacy Policy      | [src/policy/privacy-policy.ts](src/policy/privacy-policy.ts), [src/policy/exclusions.ts](src/policy/exclusions.ts)                                                                                                                                                           | `isCaptureAllowed()` and `evaluate(request)` — consent checked first, then exclusion-first node/subtree rejection (`excluded_element`) and extraction scope allowlisting (`disallowed_scope`); consulted before discovery, extraction, registration and observer handoff                                                   |

D04 implements exclusion-first policy, the bounded scanner, candidate selection and grouping, safe context extraction and the live element registry. Mutation handling remains a contract only until D05. Internal implementations are not exported from the package entry point, so the public API and bundle surface are unchanged.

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

## Known limitations

- Open Shadow DOM is not auto-traversed by the scanner; passing a `ShadowRoot` as the scan root works, and policy/grouping ancestor checks cross the host boundary.
- Unsupported scan roots fail safe with an empty completed batch; `ScanBatch` has no dedicated unsupported-scope field yet.
- Page-level URL/scope allowlists are not defined or configurable yet.
- Candidate selection is structural only: generic non-semantic wrappers and repeated content containers beyond semantic `main` / `article` / `section` regions are not selected as candidates.
- Grouping parents are restricted to selected `content_region` candidates in the same call; interactive, custom-control and media candidates are never parents, and a region candidate outside the supplied list yields `parent: null`.
- Reference-hint validation is conservative: `href` must be same-origin http(s) and is reduced to its pathname; paths or identifiers containing `@`, UUIDs or 7+ digit runs are treated as unsafe (possible false positives for numeric product IDs).
- Only `data-testid` is allowlisted as a `data_attribute` hint; the extraction scope allowlist (`id`, `href`, `data-testid`) applies globally.
- `SCAN_BATCH_SIZE` (100), scan limits and `MAX_REGISTRY_ENTRIES` (5000) are provisional until D06 benchmarks.
- The D01 `LiveElementRegistry` interface has no per-node `remove`; `LiveDomRegistry.remove(target)` is an implementation method for D05 mutation reconciliation and needs a contract decision.
- Detached nodes are not automatically pruned; `remove()`, `resetPage()` or `stop()` must be called by the lifecycle/mutation layer.
- `parentCandidateId` is stored as supplied and not validated against currently registered records.
- Runtime discovery is not wired: scanner, selector, grouper, extractor and registry are internal components; `capture.active` stays `false` until D05+.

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

The browser smoke test loads the production IIFE in Chromium and proves that loading it creates no runtime and causes no network, observer, listener, storage or cookie activity. It then exercises default-disabled capture, consent gating, start/stop, withdrawal, destroy and re-bootstrap.
