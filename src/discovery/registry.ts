import type {
  CandidateKind,
  ElementRecord,
  PageInstanceId,
  ReferenceHint,
  RuntimeElementId,
} from "./types";

/** Structural inputs needed to register or update a live element record. */
export interface ElementRegistration {
  readonly pageInstanceId: PageInstanceId;
  readonly candidateKind: CandidateKind;
  readonly parentCandidateId: RuntimeElementId | null;
  readonly referenceHint: ReferenceHint | null;
}

/**
 * Consumer notifications are versioned lifecycle signals only. They are not
 * analytics events and must never be forwarded directly to a transport.
 */
export interface RegistryObserver {
  onRegistered?(record: ElementRecord): void;
  onUpdated?(record: ElementRecord): void;
  onRemoved?(record: ElementRecord): void;
}

export type Unsubscribe = () => void;

/**
 * Live Element Registry boundary.
 *
 * - `discover` registers or updates a record for a node without duplicating it.
 * - `lookup` is read-only and returns `null` for an unknown target.
 * - Actual nodes stay local to the implementation (for example via WeakMap).
 * - `resetPage` clears only the affected page context; `stop` detaches all
 *   observers, cancels pending work and clears enumerable state.
 *
 * D01 defines the boundary only; no registry is implemented.
 */
export interface LiveElementRegistry {
  discover(node: Element, registration: ElementRegistration): ElementRecord;
  lookup(target: Element): ElementRecord | null;
  subscribe(observer: RegistryObserver): Unsubscribe;
  resetPage(pageInstanceId: PageInstanceId): void;
  stop(): void;
}
