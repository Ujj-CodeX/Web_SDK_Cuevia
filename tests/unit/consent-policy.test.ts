import { describe, expect, it } from "vitest";

import { CueviaError } from "../../src/core/errors";
import {
  CAPTURE_CONSENT_SCOPE,
  ConsentGate,
  isConsentStatus,
  type ConsentStatus,
} from "../../src/policy/consent";
import { EXCLUDED_SUBTREE_ATTRIBUTE } from "../../src/policy/exclusions";
import { ConsentPrivacyPolicy, type PolicyPhase } from "../../src/policy/privacy-policy";

const PHASES: readonly PolicyPhase[] = ["discovery", "extraction", "registration", "observer"];

function captureError(run: () => unknown): CueviaError {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(CueviaError);
    return error as CueviaError;
  }
  throw new Error("Expected consent handling to throw.");
}

describe("ConsentGate", () => {
  it("fails closed for unknown scopes", () => {
    const gate = new ConsentGate();

    expect(gate.status(CAPTURE_CONSENT_SCOPE)).toBe("unknown");
    expect(gate.isGranted(CAPTURE_CONSENT_SCOPE)).toBe(false);
  });

  it("tracks granted, denied, withdrawn and expired decisions", () => {
    const gate = new ConsentGate();

    gate.grant("scope");
    expect(gate.status("scope")).toBe("granted");
    expect(gate.isGranted("scope")).toBe(true);

    gate.deny("scope");
    expect(gate.status("scope")).toBe("denied");
    expect(gate.isGranted("scope")).toBe(false);

    gate.withdraw("scope");
    expect(gate.status("scope")).toBe("withdrawn");

    gate.expire("scope");
    expect(gate.status("scope")).toBe("expired");

    gate.set("scope", "granted");
    expect(gate.isGranted("scope")).toBe(true);

    gate.clear();
    expect(gate.status("scope")).toBe("unknown");
  });

  it("keeps scopes isolated", () => {
    const gate = new ConsentGate();

    gate.grant("scope-a");

    expect(gate.isGranted("scope-a")).toBe(true);
    expect(gate.status("scope-b")).toBe("unknown");
  });

  it("rejects invalid scopes and statuses", () => {
    const gate = new ConsentGate();

    expect(captureError(() => gate.grant("  ")).code).toBe("INVALID_CONSENT_SCOPE");
    expect(captureError(() => gate.set("scope", "maybe" as unknown as ConsentStatus)).code).toBe(
      "INVALID_CONSENT_STATUS",
    );
    expect(isConsentStatus("granted")).toBe(true);
    expect(isConsentStatus("unknown")).toBe(false);
  });
});

describe("ConsentPrivacyPolicy", () => {
  it("denies every phase until consent is granted", () => {
    const policy = new ConsentPrivacyPolicy(new ConsentGate());

    expect(policy.isCaptureAllowed()).toEqual({
      allowed: false,
      reason: "consent_not_granted",
    });
    for (const phase of PHASES) {
      expect(policy.evaluate({ phase })).toEqual({
        allowed: false,
        reason: "consent_not_granted",
      });
    }
  });

  it("allows every phase only while the capture scope is granted", () => {
    const gate = new ConsentGate();
    const policy = new ConsentPrivacyPolicy(gate);
    gate.grant(CAPTURE_CONSENT_SCOPE);

    for (const phase of PHASES) {
      expect(policy.evaluate({ phase })).toEqual({ allowed: true, reason: "allowed" });
    }

    gate.withdraw(CAPTURE_CONSENT_SCOPE);

    for (const phase of PHASES) {
      expect(policy.evaluate({ phase })).toEqual({
        allowed: false,
        reason: "consent_not_granted",
      });
    }
  });

  it("checks only its configured scope", () => {
    const gate = new ConsentGate();
    const policy = new ConsentPrivacyPolicy(gate, "custom-scope");
    gate.grant(CAPTURE_CONSENT_SCOPE);

    expect(policy.isCaptureAllowed().allowed).toBe(false);

    gate.grant("custom-scope");

    expect(policy.isCaptureAllowed().allowed).toBe(true);
  });

  it("returns frozen decisions", () => {
    const policy = new ConsentPrivacyPolicy(new ConsentGate());

    expect(Object.isFrozen(policy.isCaptureAllowed())).toBe(true);
  });

  describe("exclusion rules", () => {
    function createExcludedNode(): Element {
      const wrapper = document.createElement("div");
      wrapper.setAttribute(EXCLUDED_SUBTREE_ATTRIBUTE, "");
      const child = document.createElement("button");
      wrapper.append(child);
      return child;
    }

    it("allows ordinary elements in every phase once consent is granted", () => {
      const gate = new ConsentGate();
      const policy = new ConsentPrivacyPolicy(gate);
      const button = document.createElement("button");
      gate.grant(CAPTURE_CONSENT_SCOPE);

      for (const phase of PHASES) {
        expect(policy.evaluate({ phase, node: button })).toEqual({
          allowed: true,
          reason: "allowed",
        });
      }
    });

    it("rejects excluded elements and their descendants even with consent", () => {
      const gate = new ConsentGate();
      const policy = new ConsentPrivacyPolicy(gate);
      const excluded = createExcludedNode();
      gate.grant(CAPTURE_CONSENT_SCOPE);

      for (const phase of PHASES) {
        expect(policy.evaluate({ phase, node: excluded })).toEqual({
          allowed: false,
          reason: "excluded_element",
        });
      }
    });

    it("checks consent before reading exclusions", () => {
      const policy = new ConsentPrivacyPolicy(new ConsentGate());
      const excluded = createExcludedNode();

      expect(policy.evaluate({ phase: "discovery", node: excluded })).toEqual({
        allowed: false,
        reason: "consent_not_granted",
      });
    });

    it("returns frozen exclusion decisions", () => {
      const gate = new ConsentGate();
      const policy = new ConsentPrivacyPolicy(gate);
      gate.grant(CAPTURE_CONSENT_SCOPE);
      const decision = policy.evaluate({ phase: "discovery", node: createExcludedNode() });

      expect(Object.isFrozen(decision)).toBe(true);
    });

    it("allows only allowlisted extraction scope names", () => {
      const gate = new ConsentGate();
      const policy = new ConsentPrivacyPolicy(gate);
      gate.grant(CAPTURE_CONSENT_SCOPE);

      for (const scope of ["id", "href", "data-testid"]) {
        expect(policy.evaluate({ phase: "extraction", scope })).toEqual({
          allowed: true,
          reason: "allowed",
        });
      }

      for (const scope of ["value", "textContent", "innerText", "innerHTML", "unknown-attr"]) {
        expect(policy.evaluate({ phase: "extraction", scope })).toEqual({
          allowed: false,
          reason: "disallowed_scope",
        });
      }
    });

    it("checks consent before rejecting a disallowed scope", () => {
      const policy = new ConsentPrivacyPolicy(new ConsentGate());

      expect(policy.evaluate({ phase: "extraction", scope: "value" })).toEqual({
        allowed: false,
        reason: "consent_not_granted",
      });
    });
  });
});
