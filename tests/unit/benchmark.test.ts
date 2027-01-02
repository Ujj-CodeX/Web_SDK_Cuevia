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

function now(): number {
  return performance.now();
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

async function flush(): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
  await Promise.resolve();
}

function createComponents(registry: LiveDomRegistry) {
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

describe("D06 representative benchmarks (jsdom)", () => {
  it("records discovery timing measurements", async () => {
    const metrics: Record<string, number> = {};

    // 1. Full scan of 1000 buttons under a semantic region.
    const fullRegistry = new LiveDomRegistry();
    const full = createComponents(fullRegistry);
    const fullMain = document.createElement("main");
    for (let index = 0; index < 1000; index += 1) {
      fullMain.append(document.createElement("button"));
    }
    document.body.append(fullMain);
    const fullStart = now();
    const fullResult = await full.pipeline.discoverScope({
      root: fullMain,
      pageInstanceId: "page-1",
      limits: { maxElements: 2000, maxDepth: 10 },
    });
    metrics.largeDomScan1000Ms = round(now() - fullStart);
    expect(fullResult.registeredCount).toBe(1001);
    document.body.replaceChildren();

    // 2. Same DOM under a 500-element scan budget.
    const limitedRegistry = new LiveDomRegistry();
    const limited = createComponents(limitedRegistry);
    const limitedMain = document.createElement("main");
    for (let index = 0; index < 1000; index += 1) {
      limitedMain.append(document.createElement("button"));
    }
    document.body.append(limitedMain);
    const limitedStart = now();
    const limitedResult = await limited.pipeline.discoverScope({
      root: limitedMain,
      pageInstanceId: "page-1",
      limits: { maxElements: 500, maxDepth: 10 },
    });
    metrics.limitedScan500Ms = round(now() - limitedStart);
    expect(limitedResult.truncated).toBe(true);
    document.body.replaceChildren();

    // 3. Registry discovery throughput with a 200-entry bound.
    const registry = new LiveDomRegistry({ maxEntries: 200 });
    const registryStart = now();
    for (let index = 0; index < 1000; index += 1) {
      registry.discover(document.createElement("button"), {
        pageInstanceId: "page-1",
        candidateKind: "interactive",
        parentCandidateId: null,
        referenceHint: null,
      });
    }
    metrics.registryDiscover1000Ms = round(now() - registryStart);

    // 4. Mutation storm: 500 appended elements, 100-root queue bound.
    const stormRegistry = new LiveDomRegistry({ maxEntries: 200 });
    const storm = createComponents(stormRegistry);
    let dropped = 0;
    const handler = new DomMutationHandler({
      pipeline: storm.pipeline,
      registry: stormRegistry,
      policy: storm.policy,
      selector: storm.selector,
      pageInstanceId: "page-1",
      maxPendingRoots: 100,
      onOverflow: (count) => {
        dropped += count;
      },
    });
    handlers.push(handler);
    handler.start(document);
    const stormStart = now();
    for (let index = 0; index < 500; index += 1) {
      document.body.append(document.createElement("button"));
    }
    await flush();
    metrics.mutationStorm500Ms = round(now() - stormStart);
    metrics.mutationStormDropped = dropped;
    expect(dropped).toBeGreaterThan(0);
    handler.stop();
    document.body.replaceChildren();

    // 5. On-demand discovery through a 30-level ancestor chain (bounded to 4).
    const section = document.createElement("section");
    let parent: Element = section;
    for (let index = 0; index < 30; index += 1) {
      const wrapper = document.createElement("div");
      parent.append(wrapper);
      parent = wrapper;
    }
    const target = document.createElement("button");
    parent.append(target);
    document.body.append(section);
    const onDemandRegistry = new LiveDomRegistry();
    const onDemand = createComponents(onDemandRegistry);
    const onDemandStart = now();
    const onDemandRecord = await onDemand.pipeline.discoverTarget({
      target,
      pageInstanceId: "page-1",
    });
    metrics.onDemandDeepChain30Ms = round(now() - onDemandStart);
    expect(onDemandRecord).not.toBeNull();

    console.log("CUEVIA_BENCHMARK " + JSON.stringify(metrics));
    expect(Object.keys(metrics).length).toBeGreaterThanOrEqual(6);
  });
});
