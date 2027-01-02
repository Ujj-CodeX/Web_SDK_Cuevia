import { afterEach, describe, expect, it } from "vitest";

import { CueviaError } from "../../src/core/errors";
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

interface HandlerFixture {
  readonly gate: ConsentGate;
  readonly registry: LiveDomRegistry;
  readonly handler: DomMutationHandler;
}

function createHandler(
  options: {
    maxPendingRoots?: number;
    onOverflow?: (droppedRoots: number) => void;
  } = {},
): HandlerFixture {
  const gate = new ConsentGate();
  gate.grant(CAPTURE_CONSENT_SCOPE);
  const policy = new ConsentPrivacyPolicy(gate);
  const registry = new LiveDomRegistry();
  const selector = new StructuralCandidateSelector(policy);
  const pipeline = new DiscoveryPipeline({
    policy,
    scanner: new BoundedDomScanner(policy),
    selector,
    grouper: new StructuralCandidateGrouper(),
    contextExtractor: new SafeStructuralContextExtractor(),
    registry,
  });
  const handler = new DomMutationHandler({
    pipeline,
    registry,
    policy,
    selector,
    pageInstanceId: "page-1",
    ...(options.maxPendingRoots === undefined ? {} : { maxPendingRoots: options.maxPendingRoots }),
    ...(options.onOverflow === undefined ? {} : { onOverflow: options.onOverflow }),
  });
  handlers.push(handler);
  return { gate, registry, handler };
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

async function flushMutations(): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
  await Promise.resolve();
}

describe("DomMutationHandler lifecycle", () => {
  it("discovers added subtrees and is idempotent on repeated start", async () => {
    const { handler, registry } = createHandler();
    handler.start(document);
    handler.start(document);

    const container = mount("<main><button>Buy</button></main>");
    const main = requireElement(container, "main");
    const button = requireElement(container, "button");
    await flushMutations();

    const mainRecord = registry.lookup(main);
    const buttonRecord = registry.lookup(button);
    expect(buttonRecord).not.toBeNull();
    expect(buttonRecord?.parentCandidateId).toBe(mainRecord?.runtimeElementId);
    expect(buttonRecord?.presentationRevision).toBe(1);

    handler.stop();
    const later = document.createElement("button");
    document.body.append(later);
    await flushMutations();
    expect(registry.lookup(later)).toBeNull();
  });

  it("registers only newly added elements and keeps existing records stable", async () => {
    const { handler, registry } = createHandler();
    handler.start(document);
    const container = mount("<main><button>One</button></main>");
    await flushMutations();

    const main = requireElement(container, "main");
    const first = requireElement(container, "button");
    const firstRecord = registry.lookup(first);
    let registeredCount = 0;
    registry.subscribe({
      onRegistered: () => {
        registeredCount += 1;
      },
    });

    const second = document.createElement("button");
    main.append(second);
    await flushMutations();

    expect(registry.lookup(first)).toBe(firstRecord);
    expect(firstRecord?.presentationRevision).toBe(1);
    const secondRecord = registry.lookup(second);
    expect(secondRecord).not.toBeNull();
    expect(secondRecord?.parentCandidateId).toBe(registry.lookup(main)?.runtimeElementId);
    expect(registeredCount).toBe(1);
  });

  it("cancels pending work and disconnects on stop", async () => {
    const { handler, registry } = createHandler();
    handler.start(document);
    const first = document.createElement("button");
    document.body.append(first);
    handler.stop();
    await flushMutations();
    expect(registry.lookup(first)).toBeNull();

    handler.start(document);
    const second = document.createElement("button");
    document.body.append(second);
    await flushMutations();
    expect(registry.lookup(second)).not.toBeNull();
  });

  it("bounds pending roots and reports overflow through the callback", async () => {
    const overflows: number[] = [];
    const { handler } = createHandler({
      maxPendingRoots: 1,
      onOverflow: (dropped) => overflows.push(dropped),
    });
    handler.start(document);

    const first = document.createElement("button");
    const second = document.createElement("button");
    document.body.append(first, second);
    await flushMutations();

    expect(overflows.length).toBeGreaterThan(0);
    expect(overflows.reduce((sum, count) => sum + count, 0)).toBeGreaterThanOrEqual(1);
  });

  it.each([0, -1, 1.5, Number.NaN])("rejects invalid maxPendingRoots %s", (maxPendingRoots) => {
    let thrown: unknown;
    try {
      createHandler({ maxPendingRoots });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(CueviaError);
    expect((thrown as CueviaError).code).toBe("INVALID_CONFIG");
  });
});

describe("DomMutationHandler reconciliation", () => {
  it("removes records for detached subtrees and notifies onRemoved", async () => {
    const { handler, registry } = createHandler();
    handler.start(document);
    const container = mount(
      "<main><section><button>One</button></section><button>Keep</button></main>",
    );
    await flushMutations();

    const section = requireElement(container, "section");
    const innerButton = requireElement(container, "section button");
    const keepButton = requireElement(container, "main > button");
    const sectionRecord = registry.lookup(section);
    const innerRecord = registry.lookup(innerButton);
    const keepRecord = registry.lookup(keepButton);
    const removed: string[] = [];
    registry.subscribe({
      onRemoved: (record) => {
        removed.push(record.runtimeElementId);
      },
    });

    section.remove();
    await flushMutations();

    expect(registry.lookup(section)).toBeNull();
    expect(registry.lookup(innerButton)).toBeNull();
    expect(registry.lookup(keepButton)).toBe(keepRecord);
    expect(removed).toHaveLength(2);
    expect(removed).toEqual(
      expect.arrayContaining([sectionRecord?.runtimeElementId, innerRecord?.runtimeElementId]),
    );
  });

  it("updates the parent revision without duplicating a moved element", async () => {
    const { handler, registry } = createHandler();
    handler.start(document);
    const container = mount(`
      <main>
        <section id="a"><button id="buy">Buy</button></section>
        <section id="b"></section>
      </main>
    `);
    await flushMutations();

    const button = requireElement(container, "button");
    const sectionB = requireElement(container, "#b");
    const first = registry.lookup(button);

    sectionB.append(button);
    await flushMutations();

    const updated = registry.lookup(button);
    expect(updated?.runtimeElementId).toBe(first?.runtimeElementId);
    expect(updated?.parentCandidateId).toBe(registry.lookup(sectionB)?.runtimeElementId);
    expect(updated?.presentationRevision).toBe(2);
    expect(updated?.lifecycleState).toBe("updated");
  });

  it("updates a record when its reference attribute changes", async () => {
    const { handler, registry } = createHandler();
    handler.start(document);
    const container = mount('<main><button id="buy">Buy</button></main>');
    await flushMutations();

    const button = requireElement(container, "button");
    const first = registry.lookup(button);

    button.id = "purchase";
    await flushMutations();

    const updated = registry.lookup(button);
    expect(updated?.runtimeElementId).toBe(first?.runtimeElementId);
    expect(updated?.referenceHint).toEqual({
      source: "id",
      value: "purchase",
      uncertainty: "validated",
    });
    expect(updated?.presentationRevision).toBe(2);
  });

  it("removes records under a subtree when it becomes excluded", async () => {
    const { handler, registry } = createHandler();
    handler.start(document);
    const container = mount('<main><section id="secret"><button>Secret</button></section></main>');
    await flushMutations();

    const main = requireElement(container, "main");
    const section = requireElement(container, "section");
    const button = requireElement(container, "section button");
    const mainRecord = registry.lookup(main);
    const removed: string[] = [];
    registry.subscribe({
      onRemoved: (record) => {
        removed.push(record.runtimeElementId);
      },
    });

    section.setAttribute("data-cuevia-exclude", "");
    await flushMutations();

    expect(registry.lookup(section)).toBeNull();
    expect(registry.lookup(button)).toBeNull();
    expect(registry.lookup(main)).toBe(mainRecord);
    expect(removed).toHaveLength(2);
  });

  it("registers a subtree again when its exclusion attribute is removed", async () => {
    const { handler, registry } = createHandler();
    handler.start(document);
    const container = mount(`
      <main>
        <section id="secret" data-cuevia-exclude=""><button>Secret</button></section>
      </main>
    `);
    await flushMutations();

    const main = requireElement(container, "main");
    const section = requireElement(container, "section");
    const button = requireElement(container, "section button");
    expect(registry.lookup(main)).not.toBeNull();
    expect(registry.lookup(section)).toBeNull();
    expect(registry.lookup(button)).toBeNull();

    section.removeAttribute("data-cuevia-exclude");
    await flushMutations();

    expect(registry.lookup(section)).not.toBeNull();
    expect(registry.lookup(button)?.parentCandidateId).toBe(
      registry.lookup(section)?.runtimeElementId,
    );
  });

  it("removes records when an attribute makes a candidate non-navigable", async () => {
    const { handler, registry } = createHandler();
    handler.start(document);
    const container = mount('<main><a href="/products">Products</a></main>');
    await flushMutations();

    const link = requireElement(container, "a");
    expect(registry.lookup(link)).not.toBeNull();

    link.setAttribute("href", "javascript:void(0)");
    await flushMutations();

    expect(registry.lookup(link)).toBeNull();
  });

  it("registers an element when an attribute makes it a permitted custom control", async () => {
    const { handler, registry } = createHandler();
    handler.start(document);
    const container = mount('<main><div id="custom">Open</div></main>');
    await flushMutations();

    const custom = requireElement(container, "#custom");
    expect(registry.lookup(custom)).toBeNull();

    custom.setAttribute("role", "button");
    await flushMutations();

    expect(registry.lookup(custom)?.candidateKind).toBe("custom_control");
  });
});
