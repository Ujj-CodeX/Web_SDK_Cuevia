# D05 — Mutation Handler, On-Demand Discovery and Runtime Wiring

- **Phase:** Module 01 / D05 (Mutation + on-demand + runtime wiring)
- **Specification baseline:** `Cuevia_Web_SDK_DOM_Discovery_Specification_v1.0.docx` (2 January 2027)
- **Date:** 2 January 2027
- **Status:** Complete; D06 verification and benchmarks pending

## 1. Scope delivered

D05 connects the discovery components into the live runtime lifecycle:

- `DiscoveryPipeline` composition (scanner → selector → grouper → context extractor → registry), streamed batches, cross-batch parent resolution and `discoverTarget()` on-demand discovery;
- `DomMutationHandler` with one `MutationObserver` per session, microtask-coalesced bounded reconciliation, move/remove/exclusion/non-candidate handling and abort-on-stop;
- `CueviaRuntime` wiring: `start()` attaches discovery and mutations, `capture.active` reflects actual attachment, `stop()` / consent withdrawal / `destroy()` tear down observers, scans and registry state, and `discoverTarget(target)` exposes deduplicated on-demand discovery.

Intentionally still outside Module 01 runtime: transport, event construction, catalog matching, backend integration, anonymous identity, exposure/intelligence modules and SPA route detection.

## 2. Files

| File                                    | Action  | Purpose                                                                                                                            |
| --------------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `src/discovery/discovery-pipeline.ts`   | Added   | `DiscoveryPipeline`, `discoverScope`, `discoverTarget`, `registerElements`, provisional limits and on-demand ancestry depth        |
| `src/discovery/dom-mutation-handler.ts` | Added   | `DomMutationHandler`, `MutationHandlerOptions`, `MAX_PENDING_MUTATION_ROOTS`                                                       |
| `src/core/runtime.ts`                   | Updated | Session creation, mutation + initial scan attachment, registry reuse across sessions, `capture.active`, `discoverTarget`, teardown |
| `tests/unit/discovery-pipeline.test.ts` | Added   | 10 pipeline tests for consent, exclusions, idempotent rescans, revisions, subtree parents, limits, abort and mid-run withdrawal    |
| `tests/unit/mutation-handler.test.ts`   | Added   | 15 mutation tests for add/remove/move/attribute/exclusion changes, stop/restart, overflow and invalid queue bounds                 |
| `tests/unit/runtime.test.ts`            | Updated | Active expectations updated; isolated runtime cleanup; 5 on-demand/wiring/teardown tests added                                     |
| `tests/browser/smoke.spec.ts`           | Updated | Started capture expects `active: true`; probe expects `mutationObservers: 2` across the two start sessions                         |

No module-level public exports were added. `CueviaRuntime` gains the `discoverTarget(target)` method.

## 3. Mutation handling

- **Observation scope:** `childList`, `subtree` and attributes filtered to `id`, `href`, `role`, `data-testid`, `hidden`, `inert`, `aria-hidden`, `contenteditable` and `data-cuevia-exclude`. `characterData` is not observed because discovery never reads text or values.
- **Attach once:** repeated `start(scope)` calls while active do not create another observer.
- **Coalescing and bounds:** added, removed and changed-attribute targets are deduplicated into pending sets and flushed on a microtask. Pending roots are bounded by `maxPendingRoots` (default `MAX_PENDING_MUTATION_ROOTS = 200`); overflow increments a dropped count reported through `onOverflow(droppedRoots)` instead of silently dropping coverage.
- **Containment filtering:** scan roots are deduplicated and filtered so a root inside another root is covered once (`coalesceRoots`).
- **Removals and moves:** removed elements that are still connected are treated as moved/reinserted and rescanned (no duplicate record; parent/revision updated). Disconnected subtrees have all remaining element records removed.
- **Attribute reconciliation:** changed targets are rescanned; excluded subtrees lose their records, removing an exclusion re-registers the subtree, and attributes that remove candidacy (for example a non-navigable `href`) remove the target record after selector verification.
- **Teardown:** `stop()` disconnects the observer, aborts in-flight pipeline scans, cancels scheduled flushes and clears pending sets. A new `start()` opens a fresh session.
- **Re-entrancy:** flushes are serialized; mutations arriving during an in-flight flush set a flag and are processed in the next loop iteration.

## 4. On-demand discovery

- `DiscoveryPipeline.discoverTarget({ target, pageInstanceId, maxAncestryDepth?, signal? })`:
  - returns `null` when the signal is aborted, consent is not granted, the target is disconnected, or the target itself does not become a candidate;
  - returns the existing record when the target is already registered for the same page instance;
  - otherwise builds the chain `[target, parent, ...]` up to `maxAncestryDepth` (default `DEFAULT_ON_DEMAND_ANCESTRY_DEPTH = 4`), reverses it (ancestors first), runs selector → grouper → extractor → registry on that chain only (no subtree scan), and returns the target record.
- `CueviaRuntime.discoverTarget(target)` returns `Promise<ElementRecord | null>`:
  - `null` unless the runtime is `started` with an attached session;
  - concurrent lookups for the same element share one promise (`WeakMap<Element, Promise<...>>`) and resolve to the same frozen record;
  - a stopped/withdrawn session resolves to `null`.

## 5. Runtime wiring

- **start():**
  - validation order unchanged: destroyed → already started → `capture_disabled` → `consent_required` → `no_document`;
  - creates a session with `pageInstanceId = page-N`, the shared policy, `LiveDomRegistry` (reused across sessions so runtime ids stay monotonic), `BoundedDomScanner`, `StructuralCandidateSelector`, `StructuralCandidateGrouper`, `SafeStructuralContextExtractor`, `DiscoveryPipeline` and `DomMutationHandler`;
  - starts the mutation observer **before** launching the bounded initial document scan; the initial scan runs asynchronously in the background with a caught error path;
  - `getStatus().capture.active` is `true` only when `state === "started"` and a session is attached.
- **stop()/consent withdrawal/destroy():**
  - disconnect mutation handler, abort the session `AbortController`, stop the registry (clears records and subscriptions, emits `onRemoved`), drop the session;
  - consent withdrawal via `setConsent("denied" | "withdrawn" | "expired")` triggers the same teardown; granting never auto-starts.
- **Restart:** creates a new page instance and a new observer session; the shared registry keeps monotonic ids and emits new records for the new session.
- **Bootstrap/SSR:** no DOM still returns an isolated runtime reporting `{ started: false, reason: "no_document" }` with no session.

## 6. Decisions, gaps and limitations

| Item                                                                      | Impact                                                                                                                                                           | Owner / phase                  |
| ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| D01 `LiveElementRegistry` still has no `remove` method                    | `DomMutationHandler` depends on concrete `LiveDomRegistry`; contract extension still pending                                                                     | D05 contract decision / review |
| `pageInstanceId` is generated per runtime start (`page-1`, `page-2`, ...) | No SPA route detection or public `resetPage()` trigger yet; route boundaries are not automatic                                                                   | Integration / later phase      |
| On-demand inspects only target + 4 ancestors                              | A target inside a non-semantic wrapper not present in the ancestor chain may resolve `parent: null`; subtree is not scanned                                      | D06 / rule refinement          |
| Mutation handler ignores `characterData` and non-allowlisted attributes   | Text/value changes are intentionally unobserved (never captured); other attribute changes are not reconciled                                                     | By design                      |
| Overflow reporting is internal (`onOverflow`)                             | Runtime status does not surface dropped mutation roots                                                                                                           | D06                            |
| Provisional budgets                                                       | `DEFAULT_DISCOVERY_LIMITS` (2000/32), `SCAN_BATCH_SIZE` 100, `MAX_REGISTRY_ENTRIES` 5000, `MAX_PENDING_MUTATION_ROOTS` 200, `DEFAULT_ON_DEMAND_ANCESTRY_DEPTH` 4 | D06 benchmarks                 |
| Initial scan completion not exposed publicly                              | `start()` returns immediately; `capture.active` reflects attachment, not scan completion                                                                         | By design / D06                |
| No transport/catalog/identity/exposure modules                            | Discovery records and notifications stay internal; no backend events exist                                                                                       | Out of Module 01 scope         |

## 7. Verification

Commands run from the repository root on 2 January 2027:

```bash
npm run verify
```

Results:

- `npm run typecheck` — pass
- `npm run lint` — pass (0 warnings)
- `npm run format:check` — pass
- `npm run test:unit` — 14 files, 221 tests passed
- `npm run build` — ESM, CJS, minified IIFE and declarations built (engine now included; ESM ~22.8 KB)
- `npm run test:browser` — 2 Playwright Chromium smoke tests passed; loading remains inert, started sessions construct the expected `MutationObserver` instances (2 across two starts) with zero network/listener/storage/cookie activity

Module 01 acceptance tests (DOM-T01–DOM-T14) and benchmark measurements remain the D06 release gate.

## 8. D06 readiness

- All six DOM Discovery components are implemented and wired; `capture.active` is honest.
- Unit and smoke tests cover consent, exclusions, selection, grouping, extraction, registry, pipeline, mutation reconciliation, on-demand lookup and teardown.
- D06 should run the acceptance matrix (DOM-T01–DOM-T14), benchmark limits/budgets (scan, batch, registry, mutation queue, on-demand depth), measure resource behavior on large DOM/mutation storms, and resolve the `remove()` contract decision and remaining limitation calls.
