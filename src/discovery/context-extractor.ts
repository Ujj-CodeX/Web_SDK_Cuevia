import type { PrivacyPolicy } from "../policy/privacy-policy";
import type { Candidate, CandidateKind, ReferenceHint } from "./types";

/**
 * Minimal, allowlisted structural context. D03 may extend this shape only with
 * reviewed fields; arbitrary text, input values and full DOM snapshots are
 * never valid additions.
 */
export interface StructuralContext {
  readonly candidateKind: CandidateKind;
  readonly tagName: string;
  readonly referenceHint: ReferenceHint | null;
}

export interface ExtractionRequest {
  readonly candidate: Candidate;
  /** Shared policy is consulted before any attribute or hint is read. */
  readonly policy: PrivacyPolicy;
}

/**
 * Structural Context Extractor boundary. Returns `null` when context is not
 * permitted or cannot be established safely; never fabricates values. D01
 * defines the boundary only.
 */
export interface StructuralContextExtractor {
  extract(request: ExtractionRequest): StructuralContext | null;
}
