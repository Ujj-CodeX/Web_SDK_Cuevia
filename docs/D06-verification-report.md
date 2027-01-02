# D06 — Verification Report (Module 01 DOM Discovery)

- **Phase:** Module 01 / D06 (Verification)
- **Specification baseline:** `Cuevia_Web_SDK_DOM_Discovery_Specification_v1.0.docx` (2 January 2027)
- **Date:** 2 January 2027
- **Status:** D06 complete — Module 01 DOM Discovery implemented and verified for its defined scope; open contract/limitation decisions listed below

## 1. Scope covered

- DOM-T01–DOM-T14 acceptance matrix in jsdom (`tests/unit/acceptance.test.ts`) and real Chromium (`tests/browser/acceptance.spec.ts` with production IIFE).
- Deterministic resource-budget tests (`tests/unit/resource-budgets.test.ts`) for large DOM, registry bounds, mutation storms and on-demand ancestry bounds.
- Representative benchmark measurements from the jsdom harness (`tests/unit/benchmark.test.ts`).
- Final static, unit, build and browser verification results.

Out of Module 01 scope and not exercised here: transport, event construction, catalog matching, backend ingestion, UDA processing, anonymous identity, exposure timing/intelligence and Cuevia backend APIs.

## 2. Files added or updated in D06

| File                                     | Action  | Purpose                                                             |
| ---------------------------------------- | ------- | ------------------------------------------------------------------- |
| `tests/unit/acceptance.test.ts`          | Added   | 14 integration acceptance tests mapping DOM-T01–DOM-T14             |
| `tests/browser/fixtures/acceptance.html` | Added   | Unmodified host markup fixture using the production IIFE script tag |
| `tests/browser/acceptance.spec.ts`       | Added   | 5 Chromium acceptance tests with side-effect probe                  |
| `tests/unit/resource-budgets.test.ts`    | Added   | 4 deterministic resource-budget tests                               |
| `tests/unit/benchmark.test.ts`           | Added   | Reproducible jsdom benchmark logging `CUEVIA_BENCHMARK` metrics     |
| `docs/D06-verification-report.md`        | Added   | This report                                                         |
| `README.md`, `CHANGELOG.md`              | Updated | Module 01 verification status, matrix summary and results           |

## 3. Final verification results

Command: `npm run verify` (from repository root, 2 January 2027):

| Check                  | Result                                                                 |
| ---------------------- | ---------------------------------------------------------------------- |
| `npm run typecheck`    | Pass                                                                   |
| `npm run lint`         | Pass (0 warnings)                                                      |
| `npm run format:check` | Pass                                                                   |
| `npm run test:unit`    | 17 files, 240 tests passed                                             |
| `npm run build`        | Pass — ESM 22.80 KB, CJS 22.83 KB, IIFE 22.90 KB, declarations 8.05 KB |
| `npm run test:browser` | 7 Playwright Chromium tests passed (2 smoke + 5 acceptance)            |

Unit suite composition: D01–D04 component/unit coverage plus D05 pipeline/mutation/runtime tests plus D06 acceptance, resource and benchmark tests. Browser suite runs Chromium only; Firefox and WebKit are not verified.

## 4. Acceptance matrix (DOM-T01 – DOM-T14)

| Test ID | Acceptance criterion                                                                            | Covering tests                                                                       | Status                                                                                      |
| ------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| DOM-T01 | Consent denied/unknown: no behavioural capture, registry exposure or observer activation        | `acceptance.test.ts` DOM-T01; browser acceptance 1; runtime/consent tests            | Pass                                                                                        |
| DOM-T02 | Initial static page discovers expected relevant candidates without source edits                 | `acceptance.test.ts` DOM-T02; browser acceptance 1; selector/pipeline tests          | Pass                                                                                        |
| DOM-T03 | Nested wrapper/icon/text grouped; actionable elements kept; no duplicate candidate              | `acceptance.test.ts` DOM-T03; selector/grouper tests                                 | Pass                                                                                        |
| DOM-T04 | Delayed consent/current DOM: initialize once and reconcile changes during scan                  | `acceptance.test.ts` DOM-T04; runtime/mutation tests; browser acceptance 1           | Pass                                                                                        |
| DOM-T05 | Dynamic addition/removal/reparenting updates only affected records                              | `acceptance.test.ts` DOM-T05; mutation-handler tests; browser acceptance 2           | Pass                                                                                        |
| DOM-T06 | Virtualized recycled element receives revision update or unknown; no stale context              | `acceptance.test.ts` DOM-T06; mutation-handler tests; browser acceptance 2           | Pass                                                                                        |
| DOM-T07 | On-demand lookup before initial scan completes returns same registered identity                 | `acceptance.test.ts` DOM-T07; runtime tests; browser acceptance 4                    | Pass                                                                                        |
| DOM-T08 | React/Vue/SPA-like rendering and page boundaries remain consistent                              | `acceptance.test.ts` DOM-T08; browser acceptance 3                                   | Pass with limitation (no automatic SPA route hook; restart defines page boundary)           |
| DOM-T09 | Sensitive subtree, nested exclusion, private URL and input value never appear in output         | `acceptance.test.ts` DOM-T09; exclusion/policy/extractor tests; browser acceptance 1 | Pass                                                                                        |
| DOM-T10 | Missing/ambiguous reference preserves structural evidence without fabricated business ID        | `acceptance.test.ts` DOM-T10; extractor tests; browser acceptance 4                  | Pass                                                                                        |
| DOM-T11 | Consent revoked/runtime stopped: observers disconnect, pending work cancelled, registry cleared | `acceptance.test.ts` DOM-T11; mutation-handler stop test; browser acceptance 5       | Pass                                                                                        |
| DOM-T12 | Repeated initialization/teardown: no duplicated handlers, runaway queue or retained records     | `acceptance.test.ts` DOM-T12; browser acceptance 5; smoke tests                      | Pass                                                                                        |
| DOM-T13 | Large DOM and mutation storm: bounded work/memory; degradation recorded                         | `resource-budgets.test.ts`; `acceptance.test.ts` DOM-T13; benchmark harness          | Pass (bounded; `truncated`/`onOverflow` reported)                                           |
| DOM-T14 | Unsupported scope: safe fallback, no uncaught exception, no coverage claim                      | `acceptance.test.ts` DOM-T14; scanner unsupported-root tests                         | Pass (closed Shadow DOM not auto-traversed; unsupported root returns empty completed batch) |

## 5. Representative benchmark measurements

Environment: Vitest 5.1.2 + jsdom 31 on Node 22, single run on the development machine; measurements are indicative for regression tracking, not an SLA. Command:

```bash
npx vitest run tests/unit/benchmark.test.ts --reporter=verbose
```

Observed output (`CUEVIA_BENCHMARK`):

```json
{
  "largeDomScan1000Ms": 23.32,
  "limitedScan500Ms": 8.18,
  "registryDiscover1000Ms": 1.9,
  "mutationStorm500Ms": 8.12,
  "mutationStormDropped": 400,
  "onDemandDeepChain30Ms": 0.38
}
```

| Measurement                                                      | Value    | Notes                                           |
| ---------------------------------------------------------------- | -------- | ----------------------------------------------- |
| Full scan of 1000 buttons under `main`                           | 23.32 ms | 1001 registered records, limits 2000/10         |
| Scan of 1000 buttons with `maxElements: 500`                     | 8.18 ms  | `truncated: true`; bounded coverage             |
| 1000 registry `discover` calls (`maxEntries: 200`)               | 1.9 ms   | Oldest-entry eviction keeps index bounded       |
| Mutation storm of 500 appended elements (`maxPendingRoots: 100`) | 8.12 ms  | 400 roots dropped and reported via `onOverflow` |
| On-demand discovery through 30-deep ancestor chain               | 0.38 ms  | Bounded inspection (4 ancestors by default)     |

## 6. Resource budgets in effect

| Budget                             | Default                             | Bound behavior                                        |
| ---------------------------------- | ----------------------------------- | ----------------------------------------------------- |
| `DEFAULT_DISCOVERY_LIMITS`         | `maxElements: 2000`, `maxDepth: 32` | Scan stops and reports `truncated: true`              |
| `SCAN_BATCH_SIZE`                  | 100                                 | Incremental async batches; O(depth) traversal memory  |
| `MAX_REGISTRY_ENTRIES`             | 5000                                | Oldest-entry eviction with `onRemoved`                |
| `MAX_PENDING_MUTATION_ROOTS`       | 200                                 | Excess roots dropped; `onOverflow(dropped)` reported  |
| `DEFAULT_ON_DEMAND_ANCESTRY_DEPTH` | 4                                   | Target + bounded ancestor chain only; no subtree scan |

These are provisional synthetic-fixture measurements; real customer-page calibration remains a follow-up before tuning defaults.

## 7. Known limitations and open contract gaps

| Item                                                 | Status / impact                                                                                                                                        | Decision owner                                |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------- |
| D01 `LiveElementRegistry` has no `remove` method     | `LiveDomRegistry.remove(target)` is implementation-only and used by `DomMutationHandler`; contract should be extended additively or concrete type kept | Contract decision before consumer integration |
| No public registry enumeration/subscription API      | Browser acceptance uses `discoverTarget()` plus probes; downstream observation modules will need an approved read/notify surface                       | Next integration phase                        |
| SPA route detection                                  | `pageInstanceId` increments only per runtime start; no automatic route hook or public `resetPage()` trigger                                            | Integration / later phase                     |
| Selector structural rules only                       | Generic non-semantic wrappers and repeated containers beyond `main`/`article`/`section` are not selected; no class/text/layout heuristics              | Rule refinement if accepted                   |
| Grouping parent restriction                          | Parents must be selected `content_region` candidates in the same call; interactive/media/custom controls are never parents                             | By design                                     |
| Reference-hint conservatism                          | Same-origin `href` path only; `@`, UUID and 7+ digit runs rejected (possible numeric-ID false positives); only `data-testid` allowlisted               | D06/product decision if tuning needed         |
| CSS-only hidden elements                             | Not evaluated (no layout/style reads); hosts use `data-cuevia-exclude` for sensitive subtrees                                                          | Product decision                              |
| Open/closed Shadow DOM, cross-origin iframes, canvas | Open shadow not auto-traversed; closed shadow/cross-origin iframe/canvas not guaranteed discoverable                                                   | Product limitation                            |
| Mutation observation scope                           | Only allowlisted attributes + childList; `characterData` ignored; overflow callback not surfaced through runtime status                                | By design / D06                               |
| Initial scan completion                              | `start()` returns synchronously; scan runs in background; no public completion promise                                                                 | By design                                     |
| Browser coverage                                     | Chromium only; Firefox/WebKit not verified                                                                                                             | Release/D06 follow-up                         |
| Real-page benchmarks and CI                          | Synthetic jsdom timings recorded; no real customer pages or CI workflow/npm publish configured                                                         | Release engineering                           |

## 8. Module 01 completion gate summary

- **Implemented:** all six DOM Discovery components (DOM Scanner, Candidate Selector, Candidate Grouper, Structural Context Extractor, Live Element Registry, Mutation Handler) plus shared consent/exclusion `PrivacyPolicy`, pipeline orchestration, on-demand discovery and runtime wiring.
- **Changed files:** documented in `docs/D01`–`docs/D05`; D06 adds the tests, fixture, benchmark harness and this report listed in section 2.
- **Actual results:** typecheck/lint/format clean; 17 unit files / 240 tests passed; 7 Chromium browser tests passed; ESM/CJS/IIFE + declarations build passed.
- **Benchmark measurements:** recorded in section 5.
- **Contract gaps:** `LiveElementRegistry.remove` and consumer read/notify surface decisions remain open; SPA route boundary is manual.
- **Scope reminder:** discovery produces internal records and lifecycle notifications only — no analytics events, transport, catalog matching, backend integration, anonymous identity or exposure intelligence are included. No backend/UDA tests were run or claimed.
