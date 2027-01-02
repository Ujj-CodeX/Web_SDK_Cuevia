/**
 * Mutation Handler and Element Lifecycle Management boundary: observe relevant
 * document mutations, coalesce bounded work and reconcile only affected
 * subtrees. A pure move must not duplicate a record; recycled elements must
 * surface a presentation revision update or unknown identity.
 *
 * D01 defines the boundary only; no MutationObserver is created.
 */
export interface DiscoveryMutationHandler {
  /** Attach once to the document scope; repeated calls must not duplicate work. */
  start(scope: Document): void;
  /** Disconnect observers and cancel queued reconciliation work. */
  stop(): void;
}
