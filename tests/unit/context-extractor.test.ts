import { afterEach, describe, expect, it } from "vitest";

import { SafeStructuralContextExtractor } from "../../src/discovery/structural-context-extractor";
import type { Candidate, CandidateKind } from "../../src/discovery/types";
import { CAPTURE_CONSENT_SCOPE, ConsentGate } from "../../src/policy/consent";
import {
  ConsentPrivacyPolicy,
  type PolicyRequest,
  type PrivacyPolicy,
} from "../../src/policy/privacy-policy";

const extractor = new SafeStructuralContextExtractor();

afterEach(() => {
  document.body.replaceChildren();
});

function createGrantedPolicy(): { gate: ConsentGate; policy: ConsentPrivacyPolicy } {
  const gate = new ConsentGate();
  gate.grant(CAPTURE_CONSENT_SCOPE);
  return { gate, policy: new ConsentPrivacyPolicy(gate) };
}

function mount(html: string): Element {
  const container = document.createElement("div");
  container.innerHTML = html;
  document.body.append(container);
  const element = container.firstElementChild;
  if (element === null) {
    throw new Error("Missing fixture element.");
  }
  return element;
}

function createCandidate(element: Element, kind: CandidateKind = "interactive"): Candidate {
  return { element, kind, evidence: ["test-evidence"] };
}

function extract(element: Element, policy: PrivacyPolicy, kind: CandidateKind = "interactive") {
  return extractor.extract({ candidate: createCandidate(element, kind), policy });
}

describe("SafeStructuralContextExtractor policy gating", () => {
  it("returns null when consent is not granted", () => {
    const element = mount('<button id="buy">Buy</button>');
    const policy = new ConsentPrivacyPolicy(new ConsentGate());

    expect(extract(element, policy)).toBeNull();
  });

  it("returns null when the element is excluded", () => {
    const { policy } = createGrantedPolicy();
    const hidden = mount('<button hidden id="buy">Buy</button>');
    const input = mount('<input id="email" />');

    expect(extract(hidden, policy)).toBeNull();
    expect(extract(input, policy)).toBeNull();
  });

  it("returns structural context without a hint when no reference source exists", () => {
    const { policy } = createGrantedPolicy();
    const button = mount("<button>Buy</button>");

    expect(extract(button, policy)).toEqual({
      candidateKind: "interactive",
      tagName: "button",
      referenceHint: null,
    });
  });

  it("preserves candidate kind and tag name and returns frozen context", () => {
    const { policy } = createGrantedPolicy();
    const section = mount("<section></section>");
    const context = extract(section, policy, "content_region");

    expect(context?.candidateKind).toBe("content_region");
    expect(context?.tagName).toBe("section");
    expect(context).not.toBeNull();
    expect(Object.isFrozen(context)).toBe(true);
  });
});

describe("SafeStructuralContextExtractor id hints", () => {
  it("returns a validated id hint when the id is safe and unique", () => {
    const { policy } = createGrantedPolicy();
    const button = mount('<button id="checkout-submit">Buy</button>');

    const context = extract(button, policy);

    expect(context?.referenceHint).toEqual({
      source: "id",
      value: "checkout-submit",
      uncertainty: "validated",
    });
    expect(Object.isFrozen(context?.referenceHint)).toBe(true);
  });

  it("falls back to unknown when duplicate ids make the hint ambiguous", () => {
    const { policy } = createGrantedPolicy();
    const container = document.createElement("div");
    container.innerHTML = '<button id="dup">One</button><button id="dup">Two</button>';
    document.body.append(container);
    const first = container.querySelector("button");
    if (first === null) {
      throw new Error("Missing fixture element.");
    }

    const context = extract(first, policy);

    expect(context?.referenceHint).toEqual({
      source: "unknown",
      value: null,
      uncertainty: "unknown",
    });
  });

  it.each([
    'id="user@example.com"',
    'id="user-1234567"',
    'id="550e8400-e29b-41d4-a716-446655440000"',
    'id=":r0:"',
    'id="12345"',
    'id=""',
  ])("returns unknown for unsafe or ambiguous id %s", (attribute) => {
    const { policy } = createGrantedPolicy();
    const button = mount(`<button ${attribute}>Buy</button>`);

    const context = extract(button, policy);

    expect(context?.referenceHint).toEqual({
      source: "unknown",
      value: null,
      uncertainty: "unknown",
    });
  });
});

describe("SafeStructuralContextExtractor href hints", () => {
  it("sanitizes a relative link to its path without query or fragment", () => {
    const { policy } = createGrantedPolicy();
    const link = mount(
      '<a href="/products/headphones?ref=user@example.com#reviews">Headphones</a>',
    );

    const context = extract(link, policy);

    expect(context?.referenceHint).toEqual({
      source: "href",
      value: "/products/headphones",
      uncertainty: "validated",
    });
  });

  it.each([
    '<a href="/users/user@example.com">User</a>',
    '<a href="/accounts/123456789">Account</a>',
    '<a href="/orders/550e8400-e29b-41d4-a716-446655440000">Order</a>',
    '<a href="javascript:void(0)">Script</a>',
    '<a href="https://external.example/products/x">External</a>',
    '<a href="#section">Fragment only</a>',
    '<a href="mailto:user@example.com">Mail</a>',
  ])("returns unknown for unsafe or non-navigable href %s", (html) => {
    const { policy } = createGrantedPolicy();
    const link = mount(html);

    const context = extract(link, policy);

    expect(context?.referenceHint).toEqual({
      source: "unknown",
      value: null,
      uncertainty: "unknown",
    });
  });

  it("ignores href on non-anchor elements", () => {
    const { policy } = createGrantedPolicy();
    const div = mount('<div href="/products/headphones">Not a link</div>');

    expect(extract(div, policy)?.referenceHint).toBeNull();
  });
});

describe("SafeStructuralContextExtractor data attributes and scope policy", () => {
  it("extracts an allowlisted data attribute with uncertain confidence", () => {
    const { policy } = createGrantedPolicy();
    const button = mount('<button data-testid="buy-button">Buy</button>');

    const context = extract(button, policy);

    expect(context?.referenceHint).toEqual({
      source: "data_attribute",
      value: "buy-button",
      uncertainty: "uncertain",
    });
  });

  it("ignores non-allowlisted data attributes", () => {
    const { policy } = createGrantedPolicy();
    const button = mount('<button data-user-id="123456">Buy</button>');

    expect(extract(button, policy)?.referenceHint).toBeNull();
  });

  it("returns unknown when an allowlisted data attribute contains an unsafe value", () => {
    const { policy } = createGrantedPolicy();
    const button = mount('<button data-testid="user@example.com">Buy</button>');

    expect(extract(button, policy)?.referenceHint).toEqual({
      source: "unknown",
      value: null,
      uncertainty: "unknown",
    });
  });

  it("does not read an attribute when the policy denies its scope", () => {
    const link = mount('<a href="/products/headphones">Headphones</a>');
    const scopePolicy: PrivacyPolicy = {
      isCaptureAllowed: () => ({ allowed: true, reason: "allowed" }),
      evaluate: (request: PolicyRequest) =>
        request.scope === "href"
          ? { allowed: false, reason: "disallowed_scope" }
          : { allowed: true, reason: "allowed" },
    };

    const context = extract(link, scopePolicy);

    expect(context).toEqual({
      candidateKind: "interactive",
      tagName: "a",
      referenceHint: null,
    });
  });

  it("prefers a safe id over href and falls back to href when id is unsafe", () => {
    const { policy } = createGrantedPolicy();
    const withBoth = mount('<a id="nav-products" href="/products">Products</a>');
    const unsafeId = mount('<a id="user@example.com" href="/products">Products</a>');

    expect(extract(withBoth, policy)?.referenceHint?.source).toBe("id");
    expect(extract(unsafeId, policy)?.referenceHint).toEqual({
      source: "href",
      value: "/products",
      uncertainty: "validated",
    });
  });

  it("ignores value and arbitrary text attributes", () => {
    const { policy } = createGrantedPolicy();
    const button = mount('<button value="secret-value" title="Private text">Buy</button>');

    expect(extract(button, policy)?.referenceHint).toBeNull();
  });
});
