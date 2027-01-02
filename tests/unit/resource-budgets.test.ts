import { afterEach, describe, expect, it } from "vitest";

import { DiscoveryPipeline } from "../../src/discovery/discovery-pipeline";
import { BoundedDomScanner } from "../../src/discovery/dom-scanner";
import { DomMutationHandler } from "../../src/discovery/dom-mutation-handler";
import { LiveDomRegistry } from "../../src/discovery/live-registry";
import { StructuralCandidateGrouper } from "../../src/discovery/structural-candidate-grouper";
import { StructuralCandidateSelector } from "../../src/discovery/structural-candidate-selector";
import { SafeStructuralContextExtractor } from "../../src/discovery/structural-context-extractor";
import { CAPTURE_CONSENT_SCOPE, ConsentGate } from "../../src/policy/consent";
import { ConsentPrivacyPolicy } from "../../src/policy/privacy-policy";

const handlers: DomMutationHandler[] = [];

afterEach(() => {
  for (const handler of handlers) {
    handler.stop();
  }
  handlers.length = 0;
  document.body.replaceChildren();
});

async function flush(): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
  await Promise.resolve();
}

function createComponents(registry = new LiveDomRegistry()) {
  const gate = new ConsentGate();
  gate.grant(CAPTURE_CONSENT_SCOPE);
  const policy = new ConsentPrivacyPolicy(gate);
  const selector = new StructuralCandidateSelector(policy);
  const pipeline = new DiscoveryPipeline({
    policy,
    scanner: new BoundedDomScanner(policy),
    selector,
    grouper: new StructuralCandidateGrouper(),
    contextExtractor: new SafeStructuralContextExtractor(),
    registry,
  });
  return { policy, selector, pipeline, registry };
}

describe("D06 resource budgets", () => {
  it("bounds large-DOM scans and reports truncation", async () => {
    const registry = new LiveDomRegistry();
    const { pipeline } = createComponents(registry);
    const main = document.createElement("main");
    for (let index = 0; index < 3000; index += 1) {
      main.append(document.createElement("button"));
    }
    document.body.append(main);

    const result = await pipeline.discoverScope({
      root: main,
      pageInstanceId: "page-1",
      limits: { maxElements: 400, maxDepth: 10 },
    });

    expect(result.truncated).toBe(true);
    expect(result.scannedElements).toBeLessThanOrEqual(400);
    expect(result.registeredCount).toBeLessThanOrEqual(400);
    expect(main.querySelectorAll("button")).toHaveLength(3000);

    const retained = Array.from(main.querySelectorAll("button")).filter(
      (button) => registry.lookup(button) !== null,
    );
    expect(retained.length).toBeLessThanOrEqual(400);
  });

  it("bounds registry records with oldest eviction under load", () => {
    const registry = new LiveDomRegistry({ maxEntries: 100 });
    const removed: string[] = [];
    registry.subscribe({
      onRemoved: (record) => {
        removed.push(record.runtimeElementId);
      },
    });

    const buttons: HTMLButtonElement[] = [];
    for (let index = 0; index < 500; index += 1) {
      const button = document.createElement("button");
      buttons.push(button);
      registry.discover(button, {
        pageInstanceId: "page-1",
        candidateKind: "interactive",
        parentCandidateId: null,
        referenceHint: null,
      });
    }

    const first = buttons[0];
    const last = buttons[buttons.length - 1];
    if (first === undefined || last === undefined) {
      throw new Error("Missing fixture buttons.");
    }
    const retained = buttons.filter((button) => registry.lookup(button) !== null);

    expect(retained).toHaveLength(100);
    expect(removed).toHaveLength(400);
    expect(registry.lookup(first)).toBeNull();
    expect(registry.lookup(last)).not.toBeNull();
  });

  it("bounds mutation-storm queues and reports overflow", async () => {
    const registry = new LiveDomRegistry({ maxEntries: 30 });
    const { policy, selector, pipeline } = createComponents(registry);
    const overflows: number[] = [];
    const handler = new DomMutationHandler({
      pipeline,
      registry,
      policy,
      selector,
      pageInstanceId: "page-1",
      maxPendingRoots: 20,
      onOverflow: (dropped) => {
        overflows.push(dropped);
      },
    });
    handlers.push(handler);
    handler.start(document);

    for (let index = 0; index < 200; index += 1) {
      document.body.append(document.createElement("button"));
    }
    await flush();

    const dropped = overflows.reduce((sum, count) => sum + count, 0);
    const retained = Array.from(document.querySelectorAll("button")).filter(
      (button) => registry.lookup(button) !== null,
    );
    expect(dropped).toBeGreaterThanOrEqual(150);
    expect(retained.length).toBeLessThanOrEqual(30);
  });

  it("bounds on-demand ancestor inspection to the configured depth", async () => {
    const section = document.createElement("section");
    let parent: Element = section;
    for (let index = 0; index < 10; index += 1) {
      const wrapper = document.createElement("div");
      parent.append(wrapper);
      parent = wrapper;
    }
    const button = document.createElement("button");
    parent.append(button);
    document.body.append(section);

    const shallowRegistry = new LiveDomRegistry();
    const shallow = createComponents(shallowRegistry);
    const shallowRecord = await shallow.pipeline.discoverTarget({
      target: button,
      pageInstanceId: "page-1",
    });
    expect(shallowRecord).not.toBeNull();
    expect(shallowRecord?.parentCandidateId).toBeNull();
    expect(shallowRegistry.lookup(section)).toBeNull();

    const deepRegistry = new LiveDomRegistry();
    const deep = createComponents(deepRegistry);
    const deepRecord = await deep.pipeline.discoverTarget({
      target: button,
      pageInstanceId: "page-1",
      maxAncestryDepth: 12,
    });
    expect(deepRecord?.parentCandidateId).toBe(deepRegistry.lookup(section)?.runtimeElementId);
  });
});
