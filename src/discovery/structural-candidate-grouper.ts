import { parentElementOf } from "../policy/exclusions";
import type { CandidateGrouper, GroupedCandidate } from "./candidate-selector";
import type { Candidate, CandidateKind } from "./types";

/**
 * Only meaningful structural regions act as parents. Interactive, custom
 * control and media candidates stay as sibling entries in the grouped output,
 * with their nearest region parent attached for context.
 */
const PARENT_KINDS: ReadonlySet<CandidateKind> = new Set(["content_region"]);

function findParentCandidate(
  candidate: Candidate,
  byElement: ReadonlyMap<Element, Candidate>,
): Candidate | null {
  let ancestor = parentElementOf(candidate.element);
  while (ancestor !== null) {
    const ancestorCandidate = byElement.get(ancestor);
    if (ancestorCandidate !== undefined && PARENT_KINDS.has(ancestorCandidate.kind)) {
      return ancestorCandidate;
    }
    ancestor = parentElementOf(ancestor);
  }
  return null;
}

/**
 * Context-aware candidate grouper.
 *
 * - Decorated wrappers and nodes that were not selected as candidates are
 *   skipped while walking ancestors, so each candidate attaches to the nearest
 *   selected `content_region` ancestor.
 * - Independently actionable descendants remain separate candidates; they are
 *   never dropped, merged or duplicated.
 * - Only candidates supplied in the same call can be parents; when no region
 *   ancestor is present the parent is `null`.
 */
export class StructuralCandidateGrouper implements CandidateGrouper {
  group(candidates: readonly Candidate[]): readonly GroupedCandidate[] {
    const unique: Candidate[] = [];
    const byElement = new Map<Element, Candidate>();

    for (const candidate of candidates) {
      if (byElement.has(candidate.element)) {
        continue;
      }
      byElement.set(candidate.element, candidate);
      unique.push(candidate);
    }

    const grouped = unique.map((candidate) =>
      Object.freeze({
        candidate,
        parent: findParentCandidate(candidate, byElement),
      }),
    );

    return Object.freeze(grouped);
  }
}
