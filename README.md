# Cuevia Universal Web SDK

Framework-independent TypeScript foundation for the Cuevia Web SDK. Phase D01 provides the runtime, configuration, consent boundary, versioning, build pipeline and internal contracts for DOM Discovery.

> **D01 scope:** no DOM discovery, scanning, candidate selection, registry, mutation handling, transport, catalog matching, backend integration or anonymous identity is implemented yet. Capture is disabled by default, and loading the SDK activates nothing.

## Status

| Item                  | Value                                                                         |
| --------------------- | ----------------------------------------------------------------------------- |
| Phase                 | D01 — SDK Architectural Foundation                                            |
| Package               | `@cuevia/web-sdk`                                                             |
| SDK version           | `0.1.0`                                                                       |
| Public event contract | `1.1` (unchanged; discovery emits no events)                                  |
| Runtime dependencies  | none                                                                          |
| Browser global        | `Cuevia`                                                                      |
| TypeScript            | strict, including `exactOptionalPropertyTypes` and `noUncheckedIndexedAccess` |

See [docs/D01-architecture-and-preflight.md](docs/D01-architecture-and-preflight.md) for the preflight inventory, compatibility gaps, decisions, risks and D02 readiness.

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
  runtime.start(); // D01: enters "started" lifecycle only; no discovery is attached

  runtime.stop();
  runtime.destroy();
</script>
```

## Safety model

- **Load-time inert.** Loading either bundle creates no runtime, reads no DOM, adds no listeners, creates no `MutationObserver`, writes no storage or cookies and makes no network requests.
- **Capture off by default.** `capture.enabled` must be explicitly set to `true`. Omitted or `false` means `start()` always returns `capture_disabled`, even after consent is granted.
- **Consent fails closed.** Unknown, denied, withdrawn and expired consent never allow discovery. Granting consent does not auto-start the runtime; the host must call `start()`.
- **Withdrawal stops the runtime.** Setting consent to `denied`, `withdrawn` or `expired` stops a started runtime immediately. Starting again requires a new explicit grant and `start()`.
- **No discovery in D01.** Even when started, `getStatus().capture.active` is `false`. There is no scanner, selector, registry, mutation observer or transport to activate.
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

Only the keys above are accepted. API keys, backend URLs, catalog settings, identity options and customer markup hooks are intentionally absent from D01.

## Internal component boundaries

D01 defines contracts only. Later phases implement them behind these interfaces; none are exported as functional runtime components yet.

| Component                       | File                                                                       | Boundary                                                                                                                                       |
| ------------------------------- | -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| DOM Scanner                     | [src/discovery/scanner.ts](src/discovery/scanner.ts)                       | `scan(request)` yields bounded batches of elements; supports limits and cancellation; no layout reads or DOM serialization                     |
| Candidate Selector and Grouping | [src/discovery/candidate-selector.ts](src/discovery/candidate-selector.ts) | `select(elements)` returns explained structural candidates; `group(candidates)` attaches nearest meaningful parents without business semantics |
| Structural Context Extractor    | [src/discovery/context-extractor.ts](src/discovery/context-extractor.ts)   | `extract(request)` returns minimal allowlisted context and rejected/unknown unsafe hints as `null`; consults the shared policy first           |
| Live Element Registry           | [src/discovery/registry.ts](src/discovery/registry.ts)                     | `discover`, read-only `lookup`, `subscribe`, `resetPage`, `stop`; records omit live DOM nodes                                                  |
| Mutation Handler and Lifecycle  | [src/discovery/mutation-handler.ts](src/discovery/mutation-handler.ts)     | `start(scope)` attaches once; `stop()` disconnects and cancels queued work                                                                     |
| Consent and Privacy Policy      | [src/policy/privacy-policy.ts](src/policy/privacy-policy.ts)               | `isCaptureAllowed()` and `evaluate(request)` before discovery, extraction, registration and observer handoff                                   |

D01 implements the fail-closed consent baseline only. Sensitive-subtree, URL, form-value and exclusion policies are D02 work.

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
