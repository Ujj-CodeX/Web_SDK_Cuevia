import { CueviaError } from "../core/errors";

/** Consent scope used for DOM Discovery capture in Module 01. */
export const CAPTURE_CONSENT_SCOPE = "site";

/**
 * Statuses accepted by the platform's consent contract, plus `unknown` for a
 * scope that has never been decided. `unknown` always fails closed.
 */
export type ConsentStatus = "granted" | "denied" | "withdrawn" | "expired";
export type ConsentState = ConsentStatus | "unknown";

const CONSENT_STATUSES: ReadonlySet<string> = new Set<ConsentStatus>([
  "granted",
  "denied",
  "withdrawn",
  "expired",
]);

export function isConsentStatus(value: unknown): value is ConsentStatus {
  return typeof value === "string" && CONSENT_STATUSES.has(value);
}

function assertConsentScope(scope: unknown): asserts scope is string {
  if (typeof scope !== "string" || scope.trim().length === 0) {
    throw new CueviaError("INVALID_CONSENT_SCOPE", "Consent scope must be a non-empty string.");
  }
}

export function assertConsentStatus(value: unknown): asserts value is ConsentStatus {
  if (!isConsentStatus(value)) {
    throw new CueviaError(
      "INVALID_CONSENT_STATUS",
      'Consent status must be "granted", "denied", "withdrawn" or "expired".',
    );
  }
}

/**
 * In-memory consent state shared by the runtime and privacy policy.
 *
 * This reuses the fail-closed design of the existing behavioural-intelligence
 * web SDK, extended with the platform contract's `expired` status and an
 * explicit `unknown` state. It stores no identifiers beyond the caller's scope.
 */
export class ConsentGate {
  private readonly states = new Map<string, ConsentStatus>();

  set(scope: string, status: ConsentStatus): void {
    assertConsentScope(scope);
    assertConsentStatus(status);
    this.states.set(scope, status);
  }

  grant(scope: string): void {
    this.set(scope, "granted");
  }

  deny(scope: string): void {
    this.set(scope, "denied");
  }

  withdraw(scope: string): void {
    this.set(scope, "withdrawn");
  }

  expire(scope: string): void {
    this.set(scope, "expired");
  }

  status(scope: string): ConsentState {
    assertConsentScope(scope);
    return this.states.get(scope) ?? "unknown";
  }

  isGranted(scope: string): boolean {
    return this.status(scope) === "granted";
  }

  clear(): void {
    this.states.clear();
  }
}
