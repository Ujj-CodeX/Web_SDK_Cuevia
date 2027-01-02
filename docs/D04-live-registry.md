# D04 — Live Element Registry

- **Phase:** Module 01 / D04 (Registry)
- **Specification baseline:** `Cuevia_Web_SDK_DOM_Discovery_Specification_v1.0.docx` (2 January 2027)
- **Date:** 2 January 2027
- **Status:** Complete; runtime pipeline wiring and mutation handling deferred to D05

## 1. Scope delivered

D04 implements the page-scoped live element registry:

- frozen registry records with opaque runtime-local ids and no live DOM nodes;
- register/update discovery with presentation revision and relationship updates;
- read-only lookup by element identity;
- lifecycle notifications (`onRegistered`, `onUpdated`, `onRemoved`) with independent unsubscribe;
- page reset, stop/reuse teardown and bounded enumerable index;
- explicit implementation-level removal for detached elements.

Intentionally not implemented (later phases): mutation handling, on-demand discovery, runtime pipeline attachment, transport, catalog matching, backend integration and cross-tab synchronisation.

## 2. Files

| File                             | Action | Purpose                                                                                           |
| -------------------------------- | ------ | ------------------------------------------------------------------------------------------------- |
| `src/discovery/live-registry.ts` | Added  | `LiveDomRegistry`, `MAX_REGISTRY_ENTRIES`, `LiveRegistryOptions`                                  |
| `tests/unit/registry.test.ts`    | Added  | 21 registry tests covering lifecycle, revisions, observers, teardown, bounds and detached removal |

No public API, configuration, event contract or build output changes. `src/discovery/registry.ts` D01 contract is unchanged.

## 3. Lifecycle semantics

| Operation                      | Behavior                                                                                                                                                                                                                                                   |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `discover(node, registration)` | New node registers with a new `runtimeElementId` (`el_N`), `presentationRevision: 1`, `lifecycleState: "registered"` and emits `onRegistered`. Same node + same page with unchanged fields returns the same frozen record with no notification.            |
| Context change                 | A change to `candidateKind`, `parentCandidateId` (reparent/pure move) or `referenceHint` increments `presentationRevision`, sets `lifecycleState: "updated"`, updates the stored snapshot and emits `onUpdated`. No duplicate record or runtime id change. |
| Page change                    | Same node with a different `pageInstanceId` removes the old record (`onRemoved`) and registers a new record with a new runtime id and revision 1 (`onRegistered`).                                                                                         |
| `lookup(target)`               | Read-only; returns the latest frozen record or `null` for unknown elements. Does not mutate state or notify.                                                                                                                                               |
| `remove(target)`               | Implementation method (not in the D01 interface): deletes the record, clears the WeakMap mapping, emits `onRemoved` and returns the removed snapshot or `null`.                                                                                            |
| `subscribe(observer)`          | Registers an observer token and returns an idempotent unsubscribe function. Duplicate subscriptions are independent. Observer exceptions are isolated.                                                                                                     |
| `resetPage(pageInstanceId)`    | Deletes only records for that page, clears their node mappings and emits `onRemoved` for each; other pages are untouched.                                                                                                                                  |
| `stop()`                       | Deletes all records, emits `onRemoved` to the currently subscribed observers, then clears subscriptions. Runtime ids remain monotonic if the registry is used again.                                                                                       |

## 4. Storage, immutability and bounds

- `Map<runtimeElementId, { element, record }>` is the bounded enumerable index; `WeakMap<Element, runtimeElementId>` provides node → id lookup without retaining nodes outside the index.
- Exposed records and reference-hint snapshots are cloned and frozen; the live DOM node never appears in a record.
- `maxEntries` defaults to `MAX_REGISTRY_ENTRIES = 5000` and must be a positive integer (`CueviaError` code `INVALID_CONFIG` otherwise).
- When the index is full, the oldest inserted entry is evicted with an `onRemoved` notification before the new record is added.

## 5. Internal decisions

- **Revision semantics:** any structural context change (`candidateKind`, `parentCandidateId`, `referenceHint`) bumps the revision. Pure reparenting updates the parent and surfaces an update without creating a duplicate record.
- **Page boundary:** a `pageInstanceId` change replaces the record rather than mutating it, so stale ids from a previous route cannot alias a new page context.
- **Reference hint immutability:** hints are cloned and frozen at registration time; caller mutations cannot alter stored records.
- **Observers:** synchronous notification snapshots; each callback is isolated in try/catch so one failing consumer cannot corrupt state or block other observers.
- **No runtime wiring:** registry remains an internal component until the mutation/on-demand lifecycle is assembled in D05.

## 6. Known limitations and gaps

| Item                                                               | Impact                                                                                                     | Owner / phase         |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- | --------------------- |
| `remove(target)` is not in the D01 `LiveElementRegistry` interface | D05 must either extend the contract or depend on `LiveDomRegistry` directly                                | D05 contract decision |
| Detached nodes are not automatically pruned                        | `lookup` keeps returning a record after node removal until `remove()`, `resetPage()` or `stop()` is called | D05 mutation handler  |
| `parentCandidateId` is not validated against registered records    | Caller must supply a valid runtime id or `null`                                                            | Pipeline / D05        |
| `MAX_REGISTRY_ENTRIES = 5000` is provisional                       | Eviction behavior under large pages is unbenchmarked                                                       | D06                   |
| No batch/transactional notification ordering                       | Observers receive synchronous per-record events in operation order; consumers must handle re-entrancy      | D05 / integration     |
| Runtime discovery is not wired                                     | `capture.active` stays `false` even after `start()`                                                        | D05                   |

## 7. Verification

Commands run from the repository root on 2 January 2027:

```bash
npm run verify
```

Results:

- `npm run typecheck` — pass
- `npm run lint` — pass (0 warnings)
- `npm run format:check` — pass
- `npm run test:unit` — 12 files, 191 tests passed (41 D01 + 49 D02 + 60 D03 + 21 D04)
- `npm run build` — ESM, CJS, minified IIFE and declarations built
- `npm run test:browser` — 2 Playwright Chromium smoke tests passed

Module 01 acceptance tests (DOM-T01–DOM-T14) remain the overall Module 01 release gate; D04 covers the registry portion and makes no full acceptance claim.

## 8. D05 readiness

- Registry provides `discover`, `lookup`, `subscribe`, `resetPage`, `stop` and implementation-level `remove` for mutation reconciliation.
- `presentationRevision` and `onUpdated` support recycled-element invalidation; `onRemoved` supports stale record cleanup.
- D05 should wire scanner → selector → grouper → extractor → registry, call `remove()` for detached nodes and `resetPage()`/`stop()` on lifecycle boundaries, then report `capture.active` honestly.
