import { CAPTURE_CONSENT_SCOPE, type ConsentGate } from "./consent";

/**
 * Stages at which downstream modules must consult the shared policy. Module 01
 * defines the boundary now; later phases add exclusion, subtree and URL rules.
 */
export type PolicyPhase = "discovery" | "extraction" | "registration" | "observer";

export type PolicyReason = "allowed" | "consent_not_granted";

export interface PolicyRequest {
  readonly phase: PolicyPhase;
  /** Element under consideration, when the phase has one. */
  readonly node?: Element;
  /** Scope inside the element, such as an attribute or subtree name. */
  readonly scope?: string;
}

export interface PolicyDecision {
  readonly allowed: boolean;
  readonly reason: PolicyReason;
}

/**
 * Shared gate consulted before discovery, extraction, registration and observer
 * handoff. Implementations must fail closed on missing or ambiguous evidence.
 */
export interface PrivacyPolicy {
  isCaptureAllowed(): PolicyDecision;
  evaluate(request: PolicyRequest): PolicyDecision;
}

const ALLOWED: PolicyDecision = Object.freeze({ allowed: true, reason: "allowed" });
const CONSENT_REQUIRED: PolicyDecision = Object.freeze({
  allowed: false,
  reason: "consent_not_granted",
});

/**
 * D01 fail-closed baseline: every phase is denied until capture consent is
 * explicitly granted for the configured scope. Sensitive-subtree, URL, form
 * value and exclusion policies are intentionally deferred to D02.
 */
export class ConsentPrivacyPolicy implements PrivacyPolicy {
  private readonly gate: ConsentGate;
  private readonly scope: string;

  constructor(gate: ConsentGate, scope: string = CAPTURE_CONSENT_SCOPE) {
    this.gate = gate;
    this.scope = scope;
  }

  isCaptureAllowed(): PolicyDecision {
    return this.gate.isGranted(this.scope) ? ALLOWED : CONSENT_REQUIRED;
  }

  evaluate(_request: PolicyRequest): PolicyDecision {
    return this.isCaptureAllowed();
  }
}
