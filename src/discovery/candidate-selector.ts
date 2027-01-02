import type { Candidate } from "./types";

/**
 * Candidate Selector boundary: recognize structural candidates deterministically
 * and explain each selection. It assigns no business semantics and reads no
 * form values or arbitrary text. D01 defines the boundary only.
 */
export interface CandidateSelector {
  select(elements: readonly Element[]): readonly Candidate[];
}

export interface GroupedCandidate {
  readonly candidate: Candidate;
  /** Nearest meaningful registered structural parent, if one exists. */
  readonly parent: Candidate | null;
}

/**
 * Context-aware grouping boundary: collapse nested decorative wrappers under a
 * meaningful structural region while keeping independently actionable
 * descendants as their own candidates. D01 defines the boundary only.
 */
export interface CandidateGrouper {
  group(candidates: readonly Candidate[]): readonly GroupedCandidate[];
}
