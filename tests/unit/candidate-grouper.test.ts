import { afterEach, describe, expect, it } from "vitest";

import type { GroupedCandidate } from "../../src/discovery/candidate-selector";
import { StructuralCandidateGrouper } from "../../src/discovery/structural-candidate-grouper";
import { StructuralCandidateSelector } from "../../src/discovery/structural-candidate-selector";
import type { Candidate, CandidateKind } from "../../src/discovery/types";
import { CAPTURE_CONSENT_SCOPE, ConsentGate } from "../../src/policy/consent";
import { ConsentPrivacyPolicy } from "../../src/policy/privacy-policy";

const grouper = new StructuralCandidateGrouper();

afterEach(() => {
  document.body.replaceChildren();
});

function candidate(element: Element, kind: CandidateKind): Candidate {
  return { element, kind, evidence: ["test-evidence"] };
}

function mount(html: string): HTMLElement {
  const container = document.createElement("div");
  container.innerHTML = html;
  document.body.append(container);
  return container;
}

function requireElement<T extends Element>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector);
  if (element === null) {
    throw new Error(`Missing fixture element: ${selector}`);
  }
  return element;
}

function parentElementOfCandidate(
  grouped: readonly GroupedCandidate[],
  element: Element,
): Element | null {
  const entry = grouped.find((item) => item.candidate.element === element);
  if (entry === undefined) {
    throw new Error("Missing grouped candidate.");
  }
  return entry.parent?.element ?? null;
}

describe("StructuralCandidateGrouper region hierarchy", () => {
  it("attaches nested content regions to their nearest region ancestor", () => {
    const container = mount(
      "<main><article><section><button>Buy</button></section></article></main>",
    );
    const main = requireElement(container, "main");
    const article = requireElement(container, "article");
    const section = requireElement(container, "section");
    const button = requireElement(container, "button");

    const grouped = grouper.group([
      candidate(main, "content_region"),
      candidate(article, "content_region"),
      candidate(section, "content_region"),
      candidate(button, "interactive"),
    ]);

    expect(parentElementOfCandidate(grouped, main)).toBeNull();
    expect(parentElementOfCandidate(grouped, article)).toBe(main);
    expect(parentElementOfCandidate(grouped, section)).toBe(article);
    expect(parentElementOfCandidate(grouped, button)).toBe(section);
  });

  it("skips decorative wrappers and attaches actionable descendants to the region", () => {
    const container = mount(`
      <main>
        <div class="wrapper"><div class="inner"><button>Buy</button></div></div>
        <div class="wrapper"><a href="/products/headphones">Headphones</a></div>
      </main>
    `);
    const main = requireElement(container, "main");
    const button = requireElement(container, "button");
    const link = requireElement(container, "a");

    const grouped = grouper.group([
      candidate(main, "content_region"),
      candidate(button, "interactive"),
      candidate(link, "interactive"),
    ]);

    expect(parentElementOfCandidate(grouped, button)).toBe(main);
    expect(parentElementOfCandidate(grouped, link)).toBe(main);
    expect(grouped).toHaveLength(3);
  });

  it("groups each candidate under its own nearest region branch", () => {
    const container = mount(`
      <main>
        <section id="a"><button>A</button></section>
        <section id="b"><button>B</button></section>
      </main>
    `);
    const main = requireElement(container, "main");
    const sectionA = requireElement(container, "#a");
    const sectionB = requireElement(container, "#b");
    const buttonA = requireElement(sectionA, "button");
    const buttonB = requireElement(sectionB, "button");

    const grouped = grouper.group([
      candidate(main, "content_region"),
      candidate(sectionA, "content_region"),
      candidate(sectionB, "content_region"),
      candidate(buttonA, "interactive"),
      candidate(buttonB, "interactive"),
    ]);

    expect(parentElementOfCandidate(grouped, sectionA)).toBe(main);
    expect(parentElementOfCandidate(grouped, sectionB)).toBe(main);
    expect(parentElementOfCandidate(grouped, buttonA)).toBe(sectionA);
    expect(parentElementOfCandidate(grouped, buttonB)).toBe(sectionB);
  });

  it("uses only content_region candidates as structural parents", () => {
    const container = mount(
      '<main><a href="/products/headphones"><img src="headphones.jpg" alt="" /></a></main>',
    );
    const main = requireElement(container, "main");
    const link = requireElement(container, "a");
    const image = requireElement(container, "img");

    const grouped = grouper.group([
      candidate(main, "content_region"),
      candidate(link, "interactive"),
      candidate(image, "media"),
    ]);

    expect(parentElementOfCandidate(grouped, link)).toBe(main);
    expect(parentElementOfCandidate(grouped, image)).toBe(main);
  });

  it("does not attach nested candidates to custom controls or media", () => {
    const container = mount('<div role="button"><img src="icon.png" alt="" /></div>');
    const customControl = requireElement(container, 'div[role="button"]');
    const image = requireElement(container, "img");

    const grouped = grouper.group([
      candidate(customControl, "custom_control"),
      candidate(image, "media"),
    ]);

    expect(parentElementOfCandidate(grouped, image)).toBeNull();
  });

  it("returns null parent when no content region ancestor is present", () => {
    const container = mount('<button>Buy</button><a href="/products">Products</a>');
    const button = requireElement(container, "button");
    const link = requireElement(container, "a");

    const grouped = grouper.group([
      candidate(button, "interactive"),
      candidate(link, "interactive"),
    ]);

    expect(parentElementOfCandidate(grouped, button)).toBeNull();
    expect(parentElementOfCandidate(grouped, link)).toBeNull();
  });

  it("groups detached subtrees using parent element links", () => {
    const article = document.createElement("article");
    const button = document.createElement("button");
    article.append(button);

    const grouped = grouper.group([
      candidate(article, "content_region"),
      candidate(button, "interactive"),
    ]);

    expect(parentElementOfCandidate(grouped, button)).toBe(article);
  });

  it("crosses an open shadow host when finding a region parent", () => {
    const host = document.createElement("div");
    document.body.append(host);
    const shadow = host.attachShadow({ mode: "open" });
    const button = document.createElement("button");
    shadow.append(button);

    const grouped = grouper.group([
      candidate(host, "content_region"),
      candidate(button, "interactive"),
    ]);

    expect(parentElementOfCandidate(grouped, button)).toBe(host);
  });
});

describe("StructuralCandidateGrouper output", () => {
  it("preserves candidate order and returns frozen grouped records", () => {
    const container = mount("<main><button>Buy</button></main>");
    const main = requireElement(container, "main");
    const button = requireElement(container, "button");
    const mainCandidate = candidate(main, "content_region");
    const buttonCandidate = candidate(button, "interactive");

    const grouped = grouper.group([buttonCandidate, mainCandidate]);

    expect(grouped[0]?.candidate).toBe(buttonCandidate);
    expect(grouped[1]?.candidate).toBe(mainCandidate);
    expect(grouped[0]?.parent).toBe(mainCandidate);
    expect(Object.isFrozen(grouped)).toBe(true);
    expect(Object.isFrozen(grouped[0])).toBe(true);
  });

  it("deduplicates repeated candidates by element identity", () => {
    const container = mount("<main><button>Buy</button></main>");
    const main = requireElement(container, "main");
    const mainCandidate = candidate(main, "content_region");
    const duplicate = candidate(main, "content_region");

    const grouped = grouper.group([mainCandidate, duplicate]);

    expect(grouped).toHaveLength(1);
    expect(grouped[0]?.candidate).toBe(mainCandidate);
  });

  it("returns an empty frozen list for no candidates", () => {
    const grouped = grouper.group([]);

    expect(grouped).toEqual([]);
    expect(Object.isFrozen(grouped)).toBe(true);
  });

  it("groups selector output for ordinary host markup", () => {
    const gate = new ConsentGate();
    gate.grant(CAPTURE_CONSENT_SCOPE);
    const selector = new StructuralCandidateSelector(new ConsentPrivacyPolicy(gate));
    const container = mount(`
      <main>
        <section>
          <div class="product-card">
            <a href="/products/headphones"><img src="headphones.jpg" alt="" /></a>
            <button>View Product</button>
          </div>
        </section>
      </main>
    `);
    const candidates = selector.select(Array.from(container.querySelectorAll("*")));
    const main = requireElement(container, "main");
    const section = requireElement(container, "section");
    const link = requireElement(container, "a");
    const image = requireElement(container, "img");
    const button = requireElement(container, "button");

    const grouped = grouper.group(candidates);

    expect(grouped).toHaveLength(5);
    expect(parentElementOfCandidate(grouped, main)).toBeNull();
    expect(parentElementOfCandidate(grouped, section)).toBe(main);
    expect(parentElementOfCandidate(grouped, link)).toBe(section);
    expect(parentElementOfCandidate(grouped, image)).toBe(section);
    expect(parentElementOfCandidate(grouped, button)).toBe(section);
  });
});
