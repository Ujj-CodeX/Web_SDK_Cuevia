/**
 * Structural candidate kinds. They describe DOM shape only and must never be
 * treated as business categories such as "product" or "checkout".
 */
export type CandidateKind = "interactive" | "content_region" | "media" | "custom_control";

/** Lifecycle state carried by registry records and notifications. */
export type RegistryLifecycleState = "registered" | "updated" | "removed";

/** Existing, allowlisted source from which a reference hint was observed. */
export type ReferenceHintSource = "id" | "href" | "data_attribute" | "unknown";

/** How much confidence extraction has in a reference hint. */
export type ReferenceHintUncertainty = "validated" | "uncertain" | "unknown";

/**
 * Optional sanitized reference. `value` is null when the hint is unknown or
 * unsafe; consumers must never derive a durable business identity from it.
 */
export interface ReferenceHint {
  readonly source: ReferenceHintSource;
  readonly value: string | null;
  readonly uncertainty: ReferenceHintUncertainty;
}

/** Opaque, runtime-local identifier. Never a DOM id or object identity. */
export type RuntimeElementId = string;

/** Identifier for the current page/document/route lifecycle context. */
export type PageInstanceId = string;

/** A structurally selected element with deterministic selection evidence. */
export interface Candidate {
  readonly element: Element;
  readonly kind: CandidateKind;
  /** Human-readable, policy-safe reasons explaining why this node was selected. */
  readonly evidence: readonly string[];
}

/**
 * Read-only registry record exposed to consumers. It deliberately omits the
 * live DOM node; node references stay local to the registry implementation.
 */
export interface ElementRecord {
  readonly runtimeElementId: RuntimeElementId;
  readonly pageInstanceId: PageInstanceId;
  readonly presentationRevision: number;
  readonly candidateKind: CandidateKind;
  readonly parentCandidateId: RuntimeElementId | null;
  readonly referenceHint: ReferenceHint | null;
  readonly lifecycleState: RegistryLifecycleState;
}
