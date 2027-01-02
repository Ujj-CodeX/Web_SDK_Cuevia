import { CAPTURE_CONSENT_SCOPE, type ConsentGate } from "./consent";
import { isElementExcluded } from "./exclusions";

/**
 * Stages at which downstream modules must consult the shared policy. Module 01
 * defines the boundary now; later phases add remaining exclusion, subtree and
 * URL rules.
 */
export type PolicyPhase = "discovery" | "extraction" | "registration" | "observer";

export type PolicyReason =
  "allowed" | "consent_not_granted" | "excluded_element" | "disallowed_scope";

/**
 * Attribute scopes extraction may read. Anything else fails closed so input
 * values, arbitrary text and HTML cannot be requested by mistake.
 */
export const ALLOWED_EXTRACTION_SCOPES: ReadonlySet<string> = new Set([
  "id",
  "href",
  "data-testid",
]);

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
const EXCLUDED: PolicyDecision = Object.freeze({
  allowed: false,
  reason: "excluded_element",
});
const DISALLOWED_SCOPE: PolicyDecision = Object.freeze({
  allowed: false,
  reason: "disallowed_scope",
});

/**
 * Fail-closed policy: consent is checked first, then exclusion-first DOM rules
 * and extraction scope allowlisting are applied before any phase-specific allow
 * rule can run.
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

  evaluate(request: PolicyRequest): PolicyDecision {
    if (!this.gate.isGranted(this.scope)) {
      return CONSENT_REQUIRED;
    }
    if (request.node !== undefined && isElementExcluded(request.node)) {
      return EXCLUDED;
    }
    if (request.scope !== undefined) {
      const normalizedScope = request.scope.trim().toLowerCase();
      if (!ALLOWED_EXTRACTION_SCOPES.has(normalizedScope)) {
        return DISALLOWED_SCOPE;
      }
    }
    return ALLOWED;
  }
}
