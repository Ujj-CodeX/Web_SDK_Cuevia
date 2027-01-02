import { afterEach, describe, expect, it, vi } from "vitest";

import { createCueviaRuntime, type CueviaRuntime } from "../../src/core/runtime";
import { DiscoveryPipeline } from "../../src/discovery/discovery-pipeline";
import { BoundedDomScanner } from "../../src/discovery/dom-scanner";
import { DomMutationHandler } from "../../src/discovery/dom-mutation-handler";
import { LiveDomRegistry } from "../../src/discovery/live-registry";
import { StructuralCandidateGrouper } from "../../src/discovery/structural-candidate-grouper";
import { StructuralCandidateSelector } from "../../src/discovery/structural-candidate-selector";
import { SafeStructuralContextExtractor } from "../../src/discovery/structural-context-extractor";
import { CAPTURE_CONSENT_SCOPE, ConsentGate } from "../../src/policy/consent";
import { ConsentPrivacyPolicy } from "../../src/policy/privacy-policy";

const runtimes: CueviaRuntime[] = [];
const handlers: DomMutationHandler[] = [];

afterEach(() => {
  for (const handler of handlers) {
    handler.stop();
  }
  handlers.length = 0;
  for (const runtime of runtimes) {
    runtime.destroy();
  }
  runtimes.length = 0;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

async function flush(): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
  await Promise.resolve();
}

function createRuntime(): CueviaRuntime {
  const runtime = createCueviaRuntime({ capture: { enabled: true } }, document);
  runtimes.push(runtime);
  return runtime;
}

function startRuntime(runtime: CueviaRuntime): void {
  runtime.setConsent("granted");
  expect(runtime.start()).toEqual({ started: true, alreadyStarted: false });
}

function requireElement<T extends Element = HTMLElement>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (element === null) {
    throw new Error(`Missing fixture element: ${selector}`);
  }
  return element;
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

describe("Module 01 acceptance matrix (DOM-T01 - DOM-T14)", () => {
  it("DOM-T01: denied or unknown consent never activates discovery", async () => {
    const NativeObserver = globalThis.MutationObserver;
    let observers = 0;
    class CountingObserver extends NativeObserver {
      constructor(callback: MutationCallback) {
        super(callback);
        observers += 1;
      }
    }
    vi.stubGlobal("MutationObserver", CountingObserver);

    const button = document.createElement("button");
    document.body.append(button);
    const runtime = createRuntime();

    expect(runtime.start()).toEqual({ started: false, reason: "consent_required" });
    expect(await runtime.discoverTarget(button)).toBeNull();
    runtime.setConsent("denied");
    expect(runtime.start()).toEqual({ started: false, reason: "consent_required" });
    await flush();

    expect(observers).toBe(0);
    expect(runtime.getStatus().capture.active).toBe(false);
  });

  it("DOM-T02: discovers expected candidates on unmodified static markup", async () => {
    document.body.innerHTML = `
      <main>
        <article>
          <a href="/products/headphones"><img src="headphones.jpg" alt="" /></a>
          <button>View Product</button>
          <span>Plain text</span>
        </article>
      </main>
    `;
    const runtime = createRuntime();
    startRuntime(runtime);
    await flush();

    const main = requireElement("main");
    const article = requireElement("article");
    const link = requireElement("a");
    const image = requireElement("img");
    const button = requireElement("button");
    const span = requireElement("span");

    const [mainRecord, articleRecord, linkRecord, imageRecord, buttonRecord] = await Promise.all([
      runtime.discoverTarget(main),
      runtime.discoverTarget(article),
      runtime.discoverTarget(link),
      runtime.discoverTarget(image),
      runtime.discoverTarget(button),
    ]);

    expect(mainRecord?.candidateKind).toBe("content_region");
    expect(articleRecord?.candidateKind).toBe("content_region");
    expect(linkRecord?.candidateKind).toBe("interactive");
    expect(imageRecord?.candidateKind).toBe("media");
    expect(buttonRecord?.candidateKind).toBe("interactive");
    expect(articleRecord?.parentCandidateId).toBe(mainRecord?.runtimeElementId);
    expect(linkRecord?.parentCandidateId).toBe(articleRecord?.runtimeElementId);
    expect(imageRecord?.parentCandidateId).toBe(articleRecord?.runtimeElementId);
    expect(buttonRecord?.parentCandidateId).toBe(articleRecord?.runtimeElementId);
    expect(await runtime.discoverTarget(span)).toBeNull();
  });

  it("DOM-T03: collapses wrappers/icons and never duplicates a node", async () => {
    document.body.innerHTML = `
      <section>
        <div class="wrapper"><button><span class="icon">★</span> Buy</button></div>
      </section>
    `;
    const runtime = createRuntime();
    startRuntime(runtime);
    await flush();

    const section = requireElement("section");
    const wrapper = requireElement(".wrapper");
    const button = requireElement("button");
    const icon = requireElement(".icon");

    expect(await runtime.discoverTarget(wrapper)).toBeNull();
    expect(await runtime.discoverTarget(icon)).toBeNull();
    const first = await runtime.discoverTarget(button);
    const second = await runtime.discoverTarget(button);
    expect(second).toBe(first);
    expect(first?.parentCandidateId).toBe(
      (await runtime.discoverTarget(section))?.runtimeElementId,
    );
  });

  it("DOM-T04: delayed consent initializes once and reconciles current DOM", async () => {
    document.body.innerHTML = '<main><button id="early">Early</button></main>';
    const runtime = createRuntime();

    expect(runtime.start()).toEqual({ started: false, reason: "consent_required" });
    startRuntime(runtime);
    expect(runtime.start()).toEqual({ started: true, alreadyStarted: true });

    const late = document.createElement("button");
    late.id = "late";
    requireElement("main").append(late);
    await flush();

    const main = requireElement("main");
    const early = requireElement("#early");
    const earlyRecord = await runtime.discoverTarget(early);
    const lateRecord = await runtime.discoverTarget(late);
    expect(earlyRecord).not.toBeNull();
    expect(lateRecord).not.toBeNull();
    expect(lateRecord?.parentCandidateId).toBe(
      (await runtime.discoverTarget(main))?.runtimeElementId,
    );
  });

  it("DOM-T05: dynamic add/remove/reparent updates only affected records", async () => {
    document.body.innerHTML = `
      <main>
        <section id="a"><button id="move">Move</button><button id="stay">Stay</button></section>
        <section id="b"></section>
      </main>
    `;
    const runtime = createRuntime();
    startRuntime(runtime);
    await flush();

    const move = requireElement("#move");
    const stay = requireElement("#stay");
    const sectionB = requireElement("#b");
    const moveBefore = await runtime.discoverTarget(move);
    const stayBefore = await runtime.discoverTarget(stay);

    sectionB.append(move);
    await flush();
    const moved = await runtime.discoverTarget(move);
    expect(moved?.runtimeElementId).toBe(moveBefore?.runtimeElementId);
    expect(moved?.parentCandidateId).toBe(
      (await runtime.discoverTarget(sectionB))?.runtimeElementId,
    );
    expect(moved?.presentationRevision).toBe((moveBefore?.presentationRevision ?? 0) + 1);
    expect(await runtime.discoverTarget(stay)).toBe(stayBefore);

    move.remove();
    await flush();
    expect(await runtime.discoverTarget(move)).toBeNull();
    sectionB.append(move);
    await flush();
    const readded = await runtime.discoverTarget(move);
    expect(readded?.runtimeElementId).not.toBe(moveBefore?.runtimeElementId);
  });

  it("DOM-T06: recycled element gets revision updates and no stale context", async () => {
    document.body.innerHTML = '<section><button id="slot-1">Item</button></section>';
    const runtime = createRuntime();
    startRuntime(runtime);
    await flush();

    const slot = requireElement<HTMLButtonElement>("#slot-1");
    const initial = await runtime.discoverTarget(slot);

    slot.id = "slot-2";
    await flush();
    const recycled = await runtime.discoverTarget(slot);
    expect(recycled?.runtimeElementId).toBe(initial?.runtimeElementId);
    expect(recycled?.presentationRevision).toBe(2);
    expect(recycled?.referenceHint).toEqual({
      source: "id",
      value: "slot-2",
      uncertainty: "validated",
    });

    slot.id = "user@example.com";
    await flush();
    const ambiguous = await runtime.discoverTarget(slot);
    expect(ambiguous?.runtimeElementId).toBe(initial?.runtimeElementId);
    expect(ambiguous?.presentationRevision).toBe(3);
    expect(ambiguous?.referenceHint).toEqual({
      source: "unknown",
      value: null,
      uncertainty: "unknown",
    });
  });

  it("DOM-T07: on-demand lookup before initial scan keeps one identity", async () => {
    document.body.innerHTML = '<section><button id="buy">Buy</button></section>';
    const runtime = createRuntime();
    startRuntime(runtime);

    const button = requireElement("#buy");
    const onDemand = runtime.discoverTarget(button);
    const concurrent = runtime.discoverTarget(button);
    expect(concurrent).toBe(onDemand);

    const record = await onDemand;
    await flush();
    const afterScan = await runtime.discoverTarget(button);
    expect(afterScan).toBe(record);
    expect(afterScan?.presentationRevision).toBe(1);
  });

  it("DOM-T08: repeated SPA rendering and restart keep page boundaries consistent", async () => {
    document.body.innerHTML = `
      <div id="root"><section><button id="first">First</button></section></div>
    `;
    const runtime = createRuntime();
    startRuntime(runtime);
    await flush();

    const root = requireElement("#root");
    const firstButton = requireElement("#first");
    expect(await runtime.discoverTarget(firstButton)).not.toBeNull();

    root.replaceChildren();
    root.innerHTML = '<section><button id="second">Second</button></section>';
    await flush();

    const secondButton = requireElement("#second");
    const secondRecord = await runtime.discoverTarget(secondButton);
    expect(secondRecord).not.toBeNull();
    expect(await runtime.discoverTarget(firstButton)).toBeNull();

    runtime.stop();
    startRuntime(runtime);
    await flush();
    const restarted = await runtime.discoverTarget(secondButton);
    expect(restarted?.runtimeElementId).not.toBe(secondRecord?.runtimeElementId);
    expect(restarted?.pageInstanceId).toBe("page-2");
  });

  it("DOM-T09: prohibited metadata never reaches registry output", async () => {
    document.body.innerHTML = `
      <main>
        <input id="email" value="secret@example.com" />
        <textarea>private text</textarea>
        <div data-cuevia-exclude=""><button id="excluded">Opted out</button></div>
        <div aria-hidden="true"><button>Hidden</button></div>
        <a href="/users/user@example.com">Private link</a>
        <button id="safe" value="secret-value" title="private title">Buy</button>
      </main>
    `;
    const runtime = createRuntime();
    startRuntime(runtime);
    await flush();

    const input = requireElement("input");
    const excluded = requireElement("#excluded");
    const hidden = requireElement('div[aria-hidden="true"] button');
    const link = requireElement("a");
    const safe = requireElement("#safe");

    expect(await runtime.discoverTarget(input)).toBeNull();
    expect(await runtime.discoverTarget(excluded)).toBeNull();
    expect(await runtime.discoverTarget(hidden)).toBeNull();

    const linkRecord = await runtime.discoverTarget(link);
    const safeRecord = await runtime.discoverTarget(safe);
    expect(linkRecord?.referenceHint).toEqual({
      source: "unknown",
      value: null,
      uncertainty: "unknown",
    });
    expect(safeRecord?.referenceHint).toEqual({
      source: "id",
      value: "safe",
      uncertainty: "validated",
    });

    const serialized = JSON.stringify([linkRecord, safeRecord]);
    for (const forbidden of [
      "secret@example.com",
      "private text",
      "secret-value",
      "private title",
      "Opted out",
      "user@example.com",
    ]) {
      expect(serialized).not.toContain(forbidden);
    }
  });

  it("DOM-T10: missing or ambiguous references never fabricate a business id", async () => {
    document.body.innerHTML = `
      <section>
        <button>No reference</button>
        <button id="dup">A</button>
        <button id="dup">B</button>
      </section>
    `;
    const runtime = createRuntime();
    startRuntime(runtime);
    await flush();

    const noRef = requireElement("section button:not([id])");
    const duplicateButtons = Array.from(
      document.querySelectorAll<HTMLButtonElement>('button[id="dup"]'),
    );
    const [dupA, dupB] = duplicateButtons;
    if (dupA === undefined || dupB === undefined) {
      throw new Error("Missing duplicate id buttons.");
    }

    expect((await runtime.discoverTarget(noRef))?.referenceHint).toBeNull();
    const aRecord = await runtime.discoverTarget(dupA);
    const bRecord = await runtime.discoverTarget(dupB);
    for (const record of [aRecord, bRecord]) {
      expect(record?.referenceHint).toEqual({
        source: "unknown",
        value: null,
        uncertainty: "unknown",
      });
    }
    expect(aRecord?.runtimeElementId).not.toBe(bRecord?.runtimeElementId);
    expect(aRecord?.runtimeElementId).not.toBe("dup");
  });

  it("DOM-T11: consent withdrawal and stop disconnect and clear the registry", async () => {
    const disconnectSpy = vi.spyOn(globalThis.MutationObserver.prototype, "disconnect");
    document.body.innerHTML = '<section><button id="buy">Buy</button></section>';
    const runtime = createRuntime();
    startRuntime(runtime);
    await flush();

    const button = requireElement("#buy");
    expect(await runtime.discoverTarget(button)).not.toBeNull();

    runtime.setConsent("withdrawn");
    expect(runtime.state).toBe("stopped");
    expect(runtime.getStatus().capture.active).toBe(false);
    expect(await runtime.discoverTarget(button)).toBeNull();
    expect(disconnectSpy).toHaveBeenCalled();

    startRuntime(runtime);
    await flush();
    expect(await runtime.discoverTarget(button)).not.toBeNull();
    runtime.stop();
    expect(runtime.getStatus().capture.active).toBe(false);
    expect(await runtime.discoverTarget(button)).toBeNull();
  });

  it("DOM-T12: repeated init/teardown has no duplicate observers or retained records", async () => {
    const NativeObserver = globalThis.MutationObserver;
    let constructed = 0;
    class CountingObserver extends NativeObserver {
      constructor(callback: MutationCallback) {
        super(callback);
        constructed += 1;
      }
    }
    vi.stubGlobal("MutationObserver", CountingObserver);
    document.body.innerHTML = "<section><button>Buy</button></section>";

    const runtime = createRuntime();
    runtime.setConsent("granted");
    expect(runtime.start()).toEqual({ started: true, alreadyStarted: false });
    expect(runtime.start()).toEqual({ started: true, alreadyStarted: true });
    await flush();
    expect(constructed).toBe(1);

    runtime.stop();
    expect(runtime.start()).toEqual({ started: true, alreadyStarted: false });
    await flush();
    expect(constructed).toBe(2);
    runtime.stop();

    expect(await runtime.discoverTarget(requireElement("button"))).toBeNull();
    runtime.destroy();
    expect(runtime.getStatus().capture.active).toBe(false);
  });

  it("DOM-T13: large DOM and mutation storm stay bounded and report degradation", async () => {
    const registry = new LiveDomRegistry({ maxEntries: 10 });
    const { policy, selector, pipeline } = createComponents(registry);
    const container = document.createElement("main");
    for (let index = 0; index < 60; index += 1) {
      container.append(document.createElement("button"));
    }
    document.body.append(container);
    const buttons = Array.from(container.querySelectorAll("button"));

    const scanResult = await pipeline.discoverScope({
      root: container,
      pageInstanceId: "page-1",
      limits: { maxElements: 25, maxDepth: 10 },
    });
    expect(scanResult.truncated).toBe(true);
    expect(scanResult.registeredCount).toBeLessThanOrEqual(25);
    const retained = buttons.filter((button) => registry.lookup(button) !== null);
    expect(retained.length).toBeLessThanOrEqual(10);
    expect(retained.length).toBeGreaterThan(0);

    const overflows: number[] = [];
    const handler = new DomMutationHandler({
      pipeline,
      registry,
      policy,
      selector,
      pageInstanceId: "page-1",
      maxPendingRoots: 2,
      onOverflow: (dropped) => overflows.push(dropped),
    });
    handlers.push(handler);
    handler.start(document);
    for (let index = 0; index < 10; index += 1) {
      document.body.append(document.createElement("button"));
    }
    await flush();
    expect(overflows.reduce((sum, count) => sum + count, 0)).toBeGreaterThanOrEqual(1);
  });

  it("DOM-T14: unsupported scopes fail safe without exceptions", async () => {
    const { pipeline, registry } = createComponents();
    const unsupportedResult = await pipeline.discoverScope({
      root: null as unknown as ParentNode,
      pageInstanceId: "page-1",
    });
    expect(unsupportedResult).toMatchObject({
      scannedElements: 0,
      registeredCount: 0,
      truncated: false,
    });

    const host = document.createElement("div");
    document.body.append(host);
    const shadow = host.attachShadow({ mode: "closed" });
    const hiddenButton = document.createElement("button");
    shadow.append(hiddenButton);

    await pipeline.discoverScope({ root: document, pageInstanceId: "page-2" });
    expect(registry.lookup(hiddenButton)).toBeNull();
  });
});
