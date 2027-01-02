import { afterEach, describe, expect, it } from "vitest";

import { DiscoveryPipeline } from "../../src/discovery/discovery-pipeline";
import { BoundedDomScanner } from "../../src/discovery/dom-scanner";
import { LiveDomRegistry } from "../../src/discovery/live-registry";
import { StructuralCandidateGrouper } from "../../src/discovery/structural-candidate-grouper";
import { StructuralCandidateSelector } from "../../src/discovery/structural-candidate-selector";
import { SafeStructuralContextExtractor } from "../../src/discovery/structural-context-extractor";
import { CAPTURE_CONSENT_SCOPE, ConsentGate } from "../../src/policy/consent";
import { ConsentPrivacyPolicy } from "../../src/policy/privacy-policy";

afterEach(() => {
  document.body.replaceChildren();
});

function createPipeline(options: { granted?: boolean } = {}): {
  gate: ConsentGate;
  registry: LiveDomRegistry;
  pipeline: DiscoveryPipeline;
} {
  const gate = new ConsentGate();
  if (options.granted !== false) {
    gate.grant(CAPTURE_CONSENT_SCOPE);
  }
  const policy = new ConsentPrivacyPolicy(gate);
  const registry = new LiveDomRegistry();
  const pipeline = new DiscoveryPipeline({
    policy,
    scanner: new BoundedDomScanner(policy),
    selector: new StructuralCandidateSelector(policy),
    grouper: new StructuralCandidateGrouper(),
    contextExtractor: new SafeStructuralContextExtractor(),
    registry,
  });
  return { gate, registry, pipeline };
}

function mount(html: string): HTMLElement {
  const container = document.createElement("div");
  container.innerHTML = html;
  document.body.append(container);
  return container;
}

function requireElement<T extends Element = Element>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector);
  if (element === null) {
    throw new Error(`Missing fixture element: ${selector}`);
  }
  return element;
}

describe("DiscoveryPipeline", () => {
  it("registers scanned candidates with safe context and grouped parent links", async () => {
    const { pipeline, registry } = createPipeline();
    const container = mount(`
      <main>
        <section>
          <a href="/products/headphones?ref=user@example.com"><img src="headphones.jpg" alt="" /></a>
          <button id="buy">Buy</button>
        </section>
      </main>
    `);
    const main = requireElement(container, "main");
    const section = requireElement(container, "section");
    const link = requireElement(container, "a");
    const image = requireElement(container, "img");
    const button = requireElement(container, "button");

    const result = await pipeline.discoverScope({
      root: container,
      pageInstanceId: "page-1",
      limits: { maxElements: 100, maxDepth: 10 },
    });

    const mainRecord = registry.lookup(main);
    const sectionRecord = registry.lookup(section);
    const linkRecord = registry.lookup(link);
    const imageRecord = registry.lookup(image);
    const buttonRecord = registry.lookup(button);

    expect(result).toEqual({
      scannedElements: 6,
      candidateCount: 5,
      registeredCount: 5,
      truncated: false,
      aborted: false,
    });
    expect(Object.isFrozen(result)).toBe(true);
    expect(mainRecord?.parentCandidateId).toBeNull();
    expect(sectionRecord?.parentCandidateId).toBe(mainRecord?.runtimeElementId);
    expect(linkRecord?.parentCandidateId).toBe(sectionRecord?.runtimeElementId);
    expect(imageRecord?.parentCandidateId).toBe(sectionRecord?.runtimeElementId);
    expect(buttonRecord?.parentCandidateId).toBe(sectionRecord?.runtimeElementId);
    expect(linkRecord?.referenceHint).toEqual({
      source: "href",
      value: "/products/headphones",
      uncertainty: "validated",
    });
    expect(buttonRecord?.referenceHint).toEqual({
      source: "id",
      value: "buy",
      uncertainty: "validated",
    });
    expect(imageRecord?.referenceHint).toBeNull();
    expect(mainRecord?.lifecycleState).toBe("registered");
  });

  it("does not read the DOM or register anything when consent is not granted", async () => {
    const { pipeline, registry } = createPipeline({ granted: false });
    const proxyRoot = new Proxy(
      {},
      {
        get() {
          throw new Error("DOM was read without consent");
        },
      },
    ) as unknown as ParentNode;

    const result = await pipeline.discoverScope({ root: proxyRoot, pageInstanceId: "page-1" });

    expect(result).toEqual({
      scannedElements: 0,
      candidateCount: 0,
      registeredCount: 0,
      truncated: false,
      aborted: false,
    });
    expect(registry.lookup(document.body)).toBeNull();
  });

  it("skips excluded elements and keeps unsafe hints as unknown", async () => {
    const { pipeline, registry } = createPipeline();
    const container = mount(`
      <main>
        <input id="email" />
        <button hidden>Hidden</button>
        <div data-cuevia-exclude=""><button>Opted out</button></div>
        <a href="/users/user@example.com">Private profile</a>
        <button>Visible</button>
      </main>
    `);
    const main = requireElement(container, "main");
    const input = requireElement(container, "input");
    const hiddenButton = requireElement(container, "button[hidden]");
    const optedOutButton = requireElement(container, "div[data-cuevia-exclude] button");
    const link = requireElement(container, "a");
    const visibleButton = requireElement(container, "main > button:not([hidden])");

    const result = await pipeline.discoverScope({ root: container, pageInstanceId: "page-1" });

    expect(registry.lookup(input)).toBeNull();
    expect(registry.lookup(hiddenButton)).toBeNull();
    expect(registry.lookup(optedOutButton)).toBeNull();
    expect(registry.lookup(main)?.runtimeElementId).toBeDefined();
    expect(registry.lookup(link)?.referenceHint).toEqual({
      source: "unknown",
      value: null,
      uncertainty: "unknown",
    });
    expect(registry.lookup(visibleButton)?.referenceHint).toBeNull();
    expect(result.registeredCount).toBe(3);
  });

  it("returns the same registry records on an unchanged re-scan", async () => {
    const { pipeline, registry } = createPipeline();
    let registeredCount = 0;
    const updated: unknown[] = [];
    registry.subscribe({
      onRegistered: () => {
        registeredCount += 1;
      },
      onUpdated: (record) => updated.push(record),
    });
    const container = mount('<main><button id="buy">Buy</button></main>');
    const button = requireElement(container, "button");

    await pipeline.discoverScope({ root: container, pageInstanceId: "page-1" });
    const first = registry.lookup(button);
    await pipeline.discoverScope({ root: container, pageInstanceId: "page-1" });
    const second = registry.lookup(button);

    expect(second).toBe(first);
    expect(first?.presentationRevision).toBe(1);
    expect(registeredCount).toBe(2);
    expect(updated).toEqual([]);
  });

  it("updates revisions when DOM context changes", async () => {
    const { pipeline, registry } = createPipeline();
    const container = mount(`
      <main>
        <section id="a"><button id="buy">Buy</button></section>
        <section id="b"></section>
      </main>
    `);
    const button = requireElement(container, "button");
    const sectionA = requireElement(container, "#a");
    const sectionB = requireElement(container, "#b");

    await pipeline.discoverScope({ root: container, pageInstanceId: "page-1" });
    const first = registry.lookup(button);
    const firstParent = registry.lookup(sectionA);

    sectionB.append(button);
    button.id = "purchase";
    await pipeline.discoverScope({ root: container, pageInstanceId: "page-1" });

    const updated = registry.lookup(button);
    expect(updated?.runtimeElementId).toBe(first?.runtimeElementId);
    expect(updated?.parentCandidateId).toBe(registry.lookup(sectionB)?.runtimeElementId);
    expect(updated?.parentCandidateId).not.toBe(firstParent?.runtimeElementId);
    expect(updated?.referenceHint).toEqual({
      source: "id",
      value: "purchase",
      uncertainty: "validated",
    });
    expect(updated?.presentationRevision).toBe(2);
    expect(updated?.lifecycleState).toBe("updated");
  });

  it("replaces records when scanning a new page instance", async () => {
    const { pipeline, registry } = createPipeline();
    const container = mount("<main><button>Buy</button></main>");
    const main = requireElement(container, "main");
    const button = requireElement(container, "button");

    await pipeline.discoverScope({ root: container, pageInstanceId: "page-1" });
    const oldMain = registry.lookup(main);
    await pipeline.discoverScope({ root: container, pageInstanceId: "page-2" });

    expect(registry.lookup(main)?.runtimeElementId).not.toBe(oldMain?.runtimeElementId);
    expect(registry.lookup(main)?.pageInstanceId).toBe("page-2");
    expect(registry.lookup(button)?.pageInstanceId).toBe("page-2");
  });

  it("resolves parent from already registered region ancestors in subtree scans", async () => {
    const { pipeline, registry } = createPipeline();
    const container = mount('<main><section><button id="buy">Buy</button></section></main>');
    const main = requireElement(container, "main");
    const section = requireElement(container, "section");
    const button = requireElement(container, "button");

    await pipeline.discoverScope({ root: container, pageInstanceId: "page-1" });
    const sectionRecord = registry.lookup(section);
    const buttonRecord = registry.lookup(button);

    const result = await pipeline.discoverScope({ root: section, pageInstanceId: "page-1" });

    expect(result.registeredCount).toBe(2);
    expect(registry.lookup(section)).toBe(sectionRecord);
    expect(registry.lookup(button)).toBe(buttonRecord);
    expect(registry.lookup(section)?.parentCandidateId).toBe(
      registry.lookup(main)?.runtimeElementId,
    );
    expect(registry.lookup(button)?.parentCandidateId).toBe(sectionRecord?.runtimeElementId);
  });

  it("propagates scan limits and truncation results", async () => {
    const { pipeline, registry } = createPipeline();
    const container = mount(
      "<main><button>One</button><button>Two</button><button>Three</button></main>",
    );
    const main = requireElement(container, "main");
    const firstButton = requireElement(container, "button:nth-of-type(1)");
    const secondButton = requireElement(container, "button:nth-of-type(2)");

    const result = await pipeline.discoverScope({
      root: main,
      pageInstanceId: "page-1",
      limits: { maxElements: 2, maxDepth: 10 },
    });

    expect(result.truncated).toBe(true);
    expect(result.registeredCount).toBe(2);
    expect(registry.lookup(main)).not.toBeNull();
    expect(registry.lookup(firstButton)).not.toBeNull();
    expect(registry.lookup(secondButton)).toBeNull();
  });

  it("respects a pre-aborted signal without touching the DOM", async () => {
    const { pipeline, registry } = createPipeline();
    const controller = new AbortController();
    controller.abort();
    const proxyRoot = new Proxy(
      {},
      {
        get() {
          throw new Error("DOM was read after abort");
        },
      },
    ) as unknown as ParentNode;

    const result = await pipeline.discoverScope({
      root: proxyRoot,
      pageInstanceId: "page-1",
      signal: controller.signal,
    });

    expect(result.aborted).toBe(true);
    expect(result.scannedElements).toBe(0);
    expect(result.registeredCount).toBe(0);
    expect(registry.lookup(document.body)).toBeNull();
  });

  it("stops registering when consent is withdrawn during the run", async () => {
    const { gate, pipeline, registry } = createPipeline();
    let withdrawn = false;
    registry.subscribe({
      onRegistered: () => {
        if (!withdrawn) {
          withdrawn = true;
          gate.withdraw(CAPTURE_CONSENT_SCOPE);
        }
      },
    });
    const container = mount(
      "<main><button>One</button><button>Two</button><button>Three</button></main>",
    );
    const main = requireElement(container, "main");
    const firstButton = requireElement(container, "button:nth-of-type(1)");
    const secondButton = requireElement(container, "button:nth-of-type(2)");

    const result = await pipeline.discoverScope({ root: container, pageInstanceId: "page-1" });

    expect(result.registeredCount).toBe(1);
    expect(registry.lookup(main)).not.toBeNull();
    expect(registry.lookup(firstButton)).toBeNull();
    expect(registry.lookup(secondButton)).toBeNull();
    expect(gate.isGranted(CAPTURE_CONSENT_SCOPE)).toBe(false);
  });
});
