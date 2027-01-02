import { afterEach, describe, expect, it } from "vitest";

import { StructuralCandidateSelector } from "../../src/discovery/structural-candidate-selector";
import type { Candidate } from "../../src/discovery/types";
import { CAPTURE_CONSENT_SCOPE, ConsentGate } from "../../src/policy/consent";
import { ConsentPrivacyPolicy } from "../../src/policy/privacy-policy";

afterEach(() => {
  document.body.replaceChildren();
});

function createGrantedSelector(): {
  gate: ConsentGate;
  selector: StructuralCandidateSelector;
} {
  const gate = new ConsentGate();
  gate.grant(CAPTURE_CONSENT_SCOPE);
  return { gate, selector: new StructuralCandidateSelector(new ConsentPrivacyPolicy(gate)) };
}

function build(html: string): HTMLElement[] {
  const container = document.createElement("div");
  container.innerHTML = html;
  document.body.append(container);
  return Array.from(container.querySelectorAll("*"));
}

function summary(candidates: readonly Candidate[]): Array<[string, string, readonly string[]]> {
  return candidates.map((candidate) => [
    candidate.element.localName,
    candidate.kind,
    candidate.evidence,
  ]);
}

describe("StructuralCandidateSelector consent and policy", () => {
  it("selects nothing when consent is not granted", () => {
    const selector = new StructuralCandidateSelector(new ConsentPrivacyPolicy(new ConsentGate()));
    const elements = build(`<a href="/products/headphones">Headphones</a><button>Buy</button>`);

    expect(selector.select(elements)).toEqual([]);
  });

  it("skips elements rejected by the shared policy", () => {
    const { selector } = createGrantedSelector();
    const container = document.createElement("div");
    container.innerHTML = `
      <button>Allowed</button>
      <div data-cuevia-exclude=""><button>Opted out</button></div>
      <div aria-hidden="true"><a href="/secret">Hidden</a></div>
    `;
    document.body.append(container);
    const elements = Array.from(container.querySelectorAll("*"));

    const candidates = selector.select(elements);

    expect(summary(candidates)).toEqual([["button", "interactive", ["native-button"]]]);
  });
});

describe("StructuralCandidateSelector classification", () => {
  it("selects navigable links as interactive with evidence", () => {
    const { selector } = createGrantedSelector();
    const elements = build(
      `<a href="/products/headphones">Headphones</a><a href="https://example.com/a">Site</a>`,
    );

    expect(summary(selector.select(elements))).toEqual([
      ["a", "interactive", ["native-link", "navigable-href"]],
      ["a", "interactive", ["native-link", "navigable-href"]],
    ]);
  });

  it.each([
    `<a href="#">Placeholder</a>`,
    `<a href="">Empty</a>`,
    `<a href="   ">Blank</a>`,
    `<a href="javascript:void(0)">JS</a>`,
    `<a href="data:text/plain,hello">Data</a>`,
    `<a href="vbscript:msgbox(1)">VBS</a>`,
    `<a>No href</a>`,
  ])("skips non-navigable link: %s", (html) => {
    const { selector } = createGrantedSelector();
    const elements = build(html);

    expect(selector.select(elements)).toEqual([]);
  });

  it("selects buttons and disclosure widgets as interactive", () => {
    const { selector } = createGrantedSelector();
    const elements = build(
      `<button type="button">View Product</button><details><summary>More</summary></details>`,
    );

    expect(summary(selector.select(elements))).toEqual([
      ["button", "interactive", ["native-button"]],
      ["details", "interactive", ["native-disclosure"]],
      ["summary", "interactive", ["native-disclosure"]],
    ]);
  });

  it("selects images and media as media candidates", () => {
    const { selector } = createGrantedSelector();
    const elements = build(
      `<img src="headphones.jpg" alt="" /><picture></picture><video></video><audio></audio>`,
    );

    expect(summary(selector.select(elements))).toEqual([
      ["img", "media", ["native-media"]],
      ["picture", "media", ["native-media"]],
      ["video", "media", ["native-media"]],
      ["audio", "media", ["native-media"]],
    ]);
  });

  it("selects semantic regions as content_region candidates", () => {
    const { selector } = createGrantedSelector();
    const elements = build(`<main></main><article></article><section></section>`);

    expect(summary(selector.select(elements))).toEqual([
      ["main", "content_region", ["semantic-region"]],
      ["article", "content_region", ["semantic-region"]],
      ["section", "content_region", ["semantic-region"]],
    ]);
  });

  it("selects permitted aria roles as custom_control but ignores arbitrary divs", () => {
    const { selector } = createGrantedSelector();
    const elements = build(`
      <div role="button">Custom Button</div>
      <div role=" TAB ">Custom Tab</div>
      <div role="presentation">Decorative</div>
      <div class="product-card"><span>Plain</span><p>Text</p></div>
    `);

    expect(summary(selector.select(elements))).toEqual([
      ["div", "custom_control", ["permitted-role"]],
      ["div", "custom_control", ["permitted-role"]],
    ]);
  });

  it("prefers native classification over permitted role", () => {
    const { selector } = createGrantedSelector();
    const elements = build(`<button role="tab">Native Button</button>`);

    expect(summary(selector.select(elements))).toEqual([
      ["button", "interactive", ["native-button"]],
    ]);
  });

  it("never reads text content or class names for selection", () => {
    const { selector } = createGrantedSelector();
    const elements = build(
      `<div class="checkout-button product">Buy now — limited offer</div><span>product</span>`,
    );

    expect(selector.select(elements)).toEqual([]);
  });
});

describe("StructuralCandidateSelector output", () => {
  it("deduplicates repeated elements and preserves input order", () => {
    const { selector } = createGrantedSelector();
    const elements = build(`<button>First</button><a href="/p">Link</a>`);
    const button = elements[0];
    const link = elements[1];
    if (button === undefined || link === undefined) {
      throw new Error("Fixture elements missing.");
    }

    const candidates = selector.select([link, button, link, button]);

    expect(summary(candidates)).toEqual([
      ["a", "interactive", ["native-link", "navigable-href"]],
      ["button", "interactive", ["native-button"]],
    ]);
  });

  it("returns frozen candidates and evidence arrays", () => {
    const { selector } = createGrantedSelector();
    const elements = build(`<button>Buy</button>`);

    const candidates = selector.select(elements);

    expect(Object.isFrozen(candidates)).toBe(true);
    expect(Object.isFrozen(candidates[0])).toBe(true);
    expect(Object.isFrozen(candidates[0]?.evidence)).toBe(true);
  });

  it("returns the same candidate shape for ordinary host markup", () => {
    const { selector } = createGrantedSelector();
    const elements = build(`
      <div class="product-card">
        <a href="/products/headphones"><img src="headphones.jpg" alt="" /></a>
        <button>View Product</button>
      </div>
    `);

    expect(summary(selector.select(elements))).toEqual([
      ["a", "interactive", ["native-link", "navigable-href"]],
      ["img", "media", ["native-media"]],
      ["button", "interactive", ["native-button"]],
    ]);
  });
});
