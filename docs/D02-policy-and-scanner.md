# D02 — Consent, Privacy Policy and DOM Scanner

- **Phase:** Module 01 / D02 (Policy + scanner)
- **Specification baseline:** `Cuevia_Web_SDK_DOM_Discovery_Specification_v1.0.docx` (2 January 2027)
- **Date:** 2 January 2027
- **Status:** Complete; runtime discovery wiring deferred to D03/D04

## 1. Scope delivered

D02 implements the policy and scanner portion of the DOM Discovery pipeline:

- exclusion-first node and subtree rules shared through `PrivacyPolicy`;
- a bounded, consent-linked `BoundedDomScanner` that enumerates eligible elements in document-order batches;
- unit coverage for exclusions, policy precedence, scan limits, batching, cancellation, consent withdrawal and unsupported roots.

Intentionally not implemented (later phases): candidate selection and grouping, reference-hint extraction, live registry, mutation handling, on-demand lookup, runtime pipeline attachment, transport, catalog matching, backend integration and page-level URL allowlists.

## 2. Files

| File                                | Action  | Purpose                                                                                              |
| ----------------------------------- | ------- | ---------------------------------------------------------------------------------------------------- |
| `src/policy/exclusions.ts`          | Added   | Tag, attribute and subtree exclusion helpers; ancestor walk includes open shadow hosts               |
| `src/policy/privacy-policy.ts`      | Updated | Added `excluded_element` reason; consent checked first, then exclusion-first rejection in `evaluate` |
| `src/discovery/dom-scanner.ts`      | Added   | `BoundedDomScanner` implementation, `SCAN_BATCH_SIZE` constant and safe root/limit validation        |
| `tests/unit/exclusions.test.ts`     | Added   | 45 exclusion and ancestor tests                                                                      |
| `tests/unit/consent-policy.test.ts` | Updated | 4 policy exclusion tests                                                                             |
| `tests/unit/dom-scanner.test.ts`    | Added   | 20 scanner tests                                                                                     |

No public API, configuration, event contract or build output changes. The scanner is internal and is not exported from `src/index.ts`.

## 3. Policy decisions

- **Consent before DOM reads.** `ConsentPrivacyPolicy.evaluate()` checks the consent gate before inspecting any node; without a grant, excluded nodes report `consent_not_granted`, not `excluded_element`.
- **Exclusion first among allow rules.** Once consent is granted, an excluded element or any descendant of an excluded subtree is rejected in every policy phase (`discovery`, `extraction`, `registration`, `observer`).
- **New `PolicyReason`.** The internal union is now `"allowed" | "consent_not_granted" | "excluded_element"`.
- **URL, attribute-value and extraction-scope rules** are not implemented yet; they will be added where those values are actually read (D03).

## 4. Exclusion rules

- **Excluded tags and their subtrees:** `base`, `datalist`, `head`, `input`, `link`, `meta`, `noscript`, `optgroup`, `option`, `output`, `script`, `select`, `style`, `template`, `textarea`, `title`.
- **Excluded attributes:** `hidden` (any value), `inert`, `aria-hidden="true"` (trimmed, case-insensitive), `contenteditable` (any value except `"false"`), and optional `data-cuevia-exclude`.
- **`data-cuevia-exclude` is presence-based:** even value `"false"` excludes. It is never required; ordinary host markup works without it.
- **Ancestor exclusion applies:** descendants of an excluded element are excluded, including across an open shadow root boundary to its host.
- **No layout or style reads:** CSS-only hiding (classes, `display: none`) is not evaluated in D02.

## 5. Scanner behaviour

- **Root handling:** an `Element` root is itself visited at depth 0; `Document`, `DocumentFragment` and `ShadowRoot` roots start with their direct element children at depth 0.
- **Traversal:** lazy depth-first pre-order in document order, keeping child-cursor frames only (O(depth) memory). Excluded subtrees are pruned and never descended into.
- **Policy linkage:** policy is injected through the constructor; `ScanRequest` is unchanged. `evaluate({ phase: "discovery", node })` runs per element.
- **Limits:** `maxElements` counts allowed elements added to batches; `maxDepth` is the maximum visited depth (root = 0). Invalid limits (non-object, negative, non-integer, `NaN`, `Infinity`) throw `CueviaError` with code `INVALID_CONFIG` synchronously from `scan()`.
- **Truncation:** `truncated` is meaningful on the final (`done: true`) batch and is true when `maxElements` was reached with pending traversal work or `maxDepth` prevented descending into an element that has children. It is conservative: depth-clipped children count even if they might later prove excluded.
- **Batches:** `SCAN_BATCH_SIZE = 100` is provisional; D06 benchmarks concrete defaults. Intermediate batches have `done: false`; final batch has `done: true`.
- **Cancellation:** a pre-aborted signal or non-granted consent yields no batches and reads no DOM. Abort or consent withdrawal mid-scan ends iteration immediately; no final batch is yielded and an unyielded partial batch is discarded.
- **Unsupported roots:** `null`, plain objects and malformed parent-like objects fall back to a single `{ elements: [], done: true, truncated: false }` batch without throwing.

## 6. Internal boundary decisions

- **Policy via constructor injection** keeps the D01 `ScanRequest` contract unchanged and lets tests inject the shared `ConsentPrivacyPolicy` or a custom `PrivacyPolicy`.
- **Runtime wiring deferred to D03/D04.** D02 has no consumer for scan results (no selector, extractor or registry). Attaching the scanner to `CueviaRuntime.start()` now would either discard traversal or misreport `capture.active`; it stays `false`.
- **Reused `INVALID_CONFIG`** instead of adding a new public `CueviaErrorCode` for scan limits validation.
- **No new dependencies.**

## 7. Known limitations and gaps

| Item                                                    | Impact                                                                                                                                                 | Owner / phase                    |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------- |
| Open Shadow DOM is not auto-traversed                   | Passing a `ShadowRoot` as the scan root works and ancestor exclusion crosses the host, but element `shadowRoot` subtrees are not entered automatically | Later approval / D05             |
| Unsupported root has no dedicated reporting field       | Safe empty fallback is returned, but `ScanBatch` cannot distinguish "unsupported" from "empty scope"                                                   | Contract decision before D05/D06 |
| "Disallowed page scopes" is undefined in the spec       | Page scope is currently limited to consent scope and excluded roots; no URL allowlist config exists                                                    | Integration / D06                |
| CSS-only hidden elements are not excluded               | No layout/style reads in D02; hosts must use `data-cuevia-exclude` for sensitive subtrees that are only CSS-hidden                                     | D06 benchmark / product decision |
| URL and attribute-value safety is not in the policy yet | Reference hints and private URLs are not extracted or validated until D03                                                                              | D03                              |
| `SCAN_BATCH_SIZE` and limits are unbenchmarked          | Provisional `100` batch size and no measured defaults                                                                                                  | D06                              |
| Excluded-heavy DOM may visit more nodes per batch       | Batch boundaries are based on emitted elements, not visited nodes                                                                                      | D06                              |
| Scanner is not attached to the runtime                  | `capture.active` remains `false` even after `start()`                                                                                                  | D03/D04                          |

## 8. Verification

Commands run from the repository root on 2 January 2027:

```bash
npm run verify
```

Results:

- `npm run typecheck` — pass
- `npm run lint` — pass (0 warnings)
- `npm run format:check` — pass
- `npm run test:unit` — 8 files, 110 tests passed (41 D01 + 49 policy/exclusion + 20 scanner)
- `npm run build` — ESM, CJS, minified IIFE and declarations built
- `npm run test:browser` — 2 Playwright Chromium smoke tests passed

Module 01 acceptance tests (DOM-T01–DOM-T14) remain the overall Module 01 release gate; D02 covers only the policy and scanner portions and makes no full acceptance claim.

## 9. D03 readiness

- `BoundedDomScanner` provides document-order `Element` batches to the candidate selector.
- `PrivacyPolicy` is the shared gate for D03 extraction rules (allowlisted attributes, safe URL validation, unknown-reference fallback).
- Runtime pipeline assembly and `capture.active` reporting should happen when a real consumer (selector/extractor/registry) exists.
