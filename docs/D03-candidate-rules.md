# D03 — Candidate Rules

- **Phase:** Module 01 / D03 (Candidate rules)
- **Specification baseline:** `Cuevia_Web_SDK_DOM_Discovery_Specification_v1.0.docx` (2 January 2027)
- **Date:** 2 January 2027
- **Status:** Complete; runtime pipeline wiring and live registry deferred to D04/D05

## 1. Scope delivered

D03 turns scanner-approved elements into explainable structural candidates and minimal safe context:

- structural candidate selection with deterministic evidence;
- context-aware grouping under the nearest selected content region;
- allowlisted structural context and safe reference hints with unknown fallback;
- extraction scope allowlisting in the shared `PrivacyPolicy`.

Intentionally not implemented (later phases): live registry, mutation handling, on-demand lookup, runtime pipeline attachment, transport, catalog matching, backend integration and page-level URL allowlists.

## 2. Files

| File                                             | Action  | Purpose                                                                             |
| ------------------------------------------------ | ------- | ----------------------------------------------------------------------------------- |
| `src/discovery/structural-candidate-selector.ts` | Added   | `StructuralCandidateSelector` implementation                                        |
| `src/discovery/structural-candidate-grouper.ts`  | Added   | `StructuralCandidateGrouper` implementation                                         |
| `src/discovery/structural-context-extractor.ts`  | Added   | `SafeStructuralContextExtractor` implementation and reference-hint sanitization     |
| `src/policy/privacy-policy.ts`                   | Updated | Added `disallowed_scope`, `ALLOWED_EXTRACTION_SCOPES` (`id`, `href`, `data-testid`) |
| `src/policy/exclusions.ts`                       | Updated | Exported shared `parentElementOf` (crosses open shadow host boundaries)             |
| `tests/unit/candidate-selector.test.ts`          | Added   | 19 selector tests                                                                   |
| `tests/unit/candidate-grouper.test.ts`           | Added   | 12 grouper tests                                                                    |
| `tests/unit/context-extractor.test.ts`           | Added   | 27 extractor tests                                                                  |
| `tests/unit/consent-policy.test.ts`              | Updated | 2 extraction scope policy tests                                                     |

No public API, configuration, event contract or build output changes. Implementations are internal and are not exported from `src/index.ts`.

## 3. Candidate selection

Selection precedence for a single node (one candidate per node):

| Rule                                                                                                                                                                                                | Kind             | Evidence                        |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | ------------------------------- |
| `a[href]` with non-empty, non-fragment, non-`javascript:`/`data:`/`vbscript:` target                                                                                                                | `interactive`    | `native-link`, `navigable-href` |
| `button`                                                                                                                                                                                            | `interactive`    | `native-button`                 |
| `details`, `summary`                                                                                                                                                                                | `interactive`    | `native-disclosure`             |
| `audio`, `img`, `picture`, `video`                                                                                                                                                                  | `media`          | `native-media`                  |
| `main`, `article`, `section`                                                                                                                                                                        | `content_region` | `semantic-region`               |
| Permitted ARIA roles: `button`, `checkbox`, `combobox`, `link`, `menuitem`, `menuitemcheckbox`, `menuitemradio`, `option`, `radio`, `searchbox`, `slider`, `spinbutton`, `switch`, `tab`, `textbox` | `custom_control` | `permitted-role`                |

- Every node is checked through `policy.evaluate({ phase: "discovery", node })` before classification; denied nodes are skipped.
- Input order is preserved; repeated elements are deduplicated by identity; candidates and evidence arrays are frozen.
- Selection never reads text content, class names, form values, layout or business semantics.

## 4. Grouping

- A candidate's `parent` is the nearest ancestor element that is itself a candidate of kind `content_region` in the same `group()` call.
- Non-candidate wrappers and non-content candidates (interactive, custom control, media) are skipped while walking ancestors, so grouping never creates duplicate records or drops actionable descendants.
- Ancestor walk crosses open shadow root boundaries to the host element.
- Every input candidate remains a separate `GroupedCandidate`; `parent` is `null` when no region ancestor is supplied. Repeated candidates are deduplicated by element identity; output order and records are frozen.

## 5. Context extraction and reference hints

- `extract(request)` returns `null` when `policy.evaluate({ phase: "extraction", node })` denies the element (consent missing, excluded element, etc.).
- Allowed context is frozen and contains only `candidateKind`, lowercase `tagName` and `referenceHint`.
- Attribute reads are gated by the shared policy scope allowlist: `id`, `href`, `data-testid`; anything else returns `disallowed_scope` without reading the attribute.
- Reference hint precedence: `id` → `href` → `data-testid`.
  - `id`: matches `[A-Za-z][A-Za-z0-9_-]{0,63}`, has no `@`, UUID or 7+ digit run, and is unique within the element's root → `{ source: "id", value, uncertainty: "validated" }`.
  - `href` (on `<a>` only): same-origin http(s) URL, reduced to its pathname (query and fragment stripped), max 256 characters, resolved via `URL`, no PII markers in raw or decoded path → `{ source: "href", value, uncertainty: "validated" }`.
  - `data-testid`: allowlisted data attribute, same identifier sanitization → `{ source: "data_attribute", value, uncertainty: "uncertain" }`.
  - Attribute present but unsafe or ambiguous → `{ source: "unknown", value: null, uncertainty: "unknown" }`.
  - No reference attribute present → `referenceHint: null`.

## 6. Internal decisions

- **Policy injection:** selector receives `PrivacyPolicy` through its constructor; extractor receives it through `ExtractionRequest`; D01 contracts are unchanged.
- **Minimal structural selector:** no class, text or layout heuristics; non-semantic wrappers are not selected. Generic product-card wrappers only become candidates if they are semantic regions, while actionable/media descendants are always kept.
- **Region-only parents:** grouping expresses structural containment under meaningful regions; actionable nodes are not treated as parents.
- **Shared ancestor walk:** `parentElementOf` is exported from `exclusions.ts` so policy exclusions and grouping use the same shadow-host-aware traversal.
- **No runtime wiring:** pipeline assembly stays deferred until a real registry/mutation consumer exists; `capture.active` remains `false`.

## 7. Known limitations and gaps

| Item                                                                             | Impact                                                                                                                                     | Owner / phase                    |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------- |
| Generic non-semantic containers and repeated content containers are not selected | `div` cards/grids without `main` / `article` / `section` remain non-candidates; grouping then has no region parent for their children      | D04/D05 or rule refinement       |
| Structural cues beyond tags and roles are not used                               | Click handlers, cursor styling, `tabindex` alone and arbitrary divs are not selected; on-demand observed activation is still pending       | D05                              |
| Grouping only considers candidates in the same call                              | A region selected in another batch is not visible; `parent` becomes `null`                                                                 | Pipeline/D04                     |
| `id` hints require a unique id in the element's root                             | Detached elements and duplicate ids fall back to `unknown`                                                                                 | Integration / D06                |
| `href` sanitization is conservative and heuristic                                | Same-origin only; query/fragment dropped; 7+ digit runs, `@` and UUID patterns rejected (possible false positives for numeric product IDs) | D06 benchmark / product decision |
| Only `data-testid` is allowlisted as a data attribute                            | Other existing `data-*` identifiers are not used                                                                                           | Policy decision                  |
| Extraction scope allowlist applies globally                                      | Future phases using `scope` must extend `ALLOWED_EXTRACTION_SCOPES` explicitly                                                             | D04/D05                          |
| Runtime pipeline is not wired                                                    | Scanner → selector → grouper → extractor → registry chain is not assembled; `capture.active` stays `false`                                 | D04/D05                          |
| Page-level URL/scope allowlists are undefined                                    | Page scope remains limited to consent scope and excluded roots                                                                             | Integration / D06                |

## 8. Verification

Commands run from the repository root on 2 January 2027:

```bash
npm run verify
```

Results:

- `npm run typecheck` — pass
- `npm run lint` — pass (0 warnings)
- `npm run format:check` — pass
- `npm run test:unit` — 11 files, 170 tests passed (41 D01 + 49 D02 + 60 D03)
- `npm run build` — ESM, CJS, minified IIFE and declarations built
- `npm run test:browser` — 2 Playwright Chromium smoke tests passed

Module 01 acceptance tests (DOM-T01–DOM-T14) remain the overall Module 01 release gate; D03 covers only the candidate-rules portion and makes no full acceptance claim.

## 9. D04 readiness

- `StructuralCandidateSelector` and `StructuralCandidateGrouper` supply candidates, evidence and parent relationships for registry records.
- `SafeStructuralContextExtractor` supplies safe structural context and reference hints without reading prohibited content.
- `PrivacyPolicy` phases (`discovery`, `extraction`, `registration`, `observer`) are ready for the registry to consult before registration and notifications.
- Runtime pipeline composition should happen with the registry/mutation work once those components exist.
