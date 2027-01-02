import { afterEach, describe, expect, it } from "vitest";

import { CueviaError } from "../../src/core/errors";
import { LiveDomRegistry, MAX_REGISTRY_ENTRIES } from "../../src/discovery/live-registry";
import type { ElementRegistration, RegistryObserver } from "../../src/discovery/registry";
import type { ElementRecord, ReferenceHint } from "../../src/discovery/types";

afterEach(() => {
  document.body.replaceChildren();
});

function mount(tagName = "button"): HTMLElement {
  const element = document.createElement(tagName);
  document.body.append(element);
  return element;
}

function registration(overrides: Partial<ElementRegistration> = {}): ElementRegistration {
  return {
    pageInstanceId: overrides.pageInstanceId ?? "page-1",
    candidateKind: overrides.candidateKind ?? "interactive",
    parentCandidateId: overrides.parentCandidateId ?? null,
    referenceHint: overrides.referenceHint ?? null,
  };
}

function createObserver(): {
  observer: RegistryObserver;
  registered: ElementRecord[];
  updated: ElementRecord[];
  removed: ElementRecord[];
} {
  const registered: ElementRecord[] = [];
  const updated: ElementRecord[] = [];
  const removed: ElementRecord[] = [];
  return {
    observer: {
      onRegistered: (record) => registered.push(record),
      onUpdated: (record) => updated.push(record),
      onRemoved: (record) => removed.push(record),
    },
    registered,
    updated,
    removed,
  };
}

describe("LiveDomRegistry registration and lookup", () => {
  it("registers a record with an opaque runtime id and frozen snapshot", () => {
    const registry = new LiveDomRegistry();
    const button = mount();
    button.id = "dom-id";

    const record = registry.discover(button, registration());

    expect(record.runtimeElementId).not.toBe("dom-id");
    expect(record.runtimeElementId.length).toBeGreaterThan(0);
    expect(record.pageInstanceId).toBe("page-1");
    expect(record.presentationRevision).toBe(1);
    expect(record.candidateKind).toBe("interactive");
    expect(record.parentCandidateId).toBeNull();
    expect(record.referenceHint).toBeNull();
    expect(record.lifecycleState).toBe("registered");
    expect(Object.isFrozen(record)).toBe(true);
    expect(registry.lookup(button)).toBe(record);
    expect(registry.lookup(document.createElement("button"))).toBeNull();
  });

  it("returns the same record without a new revision for identical discovery", () => {
    const registry = new LiveDomRegistry();
    const { observer, registered, updated } = createObserver();
    registry.subscribe(observer);
    const button = mount();

    const first = registry.discover(button, registration());
    const second = registry.discover(button, registration());

    expect(second).toBe(first);
    expect(registered).toHaveLength(1);
    expect(updated).toEqual([]);
  });

  it("increments the revision and notifies updates when context changes", () => {
    const registry = new LiveDomRegistry();
    const { observer, updated } = createObserver();
    registry.subscribe(observer);
    const card = mount("section");
    const cardRecord = registry.discover(card, registration({ candidateKind: "content_region" }));
    const button = mount();

    const first = registry.discover(button, registration());
    const withParent = registry.discover(
      button,
      registration({ parentCandidateId: cardRecord.runtimeElementId }),
    );
    const withHint = registry.discover(
      button,
      registration({
        parentCandidateId: cardRecord.runtimeElementId,
        referenceHint: { source: "id", value: "buy", uncertainty: "validated" },
      }),
    );
    const withKind = registry.discover(
      button,
      registration({
        candidateKind: "custom_control",
        parentCandidateId: cardRecord.runtimeElementId,
        referenceHint: { source: "id", value: "buy", uncertainty: "validated" },
      }),
    );

    expect(first.runtimeElementId).toBe(withParent.runtimeElementId);
    expect(withParent.runtimeElementId).toBe(withHint.runtimeElementId);
    expect(withHint.runtimeElementId).toBe(withKind.runtimeElementId);
    expect(withParent.presentationRevision).toBe(2);
    expect(withParent.lifecycleState).toBe("updated");
    expect(withHint.presentationRevision).toBe(3);
    expect(withKind.presentationRevision).toBe(4);
    expect(updated.map((record) => record.presentationRevision)).toEqual([2, 3, 4]);
    expect(registry.lookup(button)).toBe(withKind);
  });

  it("does not duplicate a record on reparent and keeps the same runtime id", () => {
    const registry = new LiveDomRegistry();
    const page = mount("main");
    const section = mount("section");
    const button = mount();
    const pageRecord = registry.discover(page, registration({ candidateKind: "content_region" }));
    const sectionRecord = registry.discover(
      section,
      registration({
        candidateKind: "content_region",
        parentCandidateId: pageRecord.runtimeElementId,
      }),
    );

    const first = registry.discover(
      button,
      registration({ parentCandidateId: pageRecord.runtimeElementId }),
    );
    const moved = registry.discover(
      button,
      registration({ parentCandidateId: sectionRecord.runtimeElementId }),
    );

    expect(moved.runtimeElementId).toBe(first.runtimeElementId);
    expect(moved.parentCandidateId).toBe(sectionRecord.runtimeElementId);
    expect(moved.presentationRevision).toBe(2);
    expect(registry.lookup(button)).toBe(moved);
  });

  it("replaces the record when the page instance changes", () => {
    const registry = new LiveDomRegistry();
    const { observer, registered, removed } = createObserver();
    registry.subscribe(observer);
    const button = mount();
    const first = registry.discover(button, registration());

    const second = registry.discover(button, registration({ pageInstanceId: "page-2" }));

    expect(second.runtimeElementId).not.toBe(first.runtimeElementId);
    expect(second.pageInstanceId).toBe("page-2");
    expect(second.presentationRevision).toBe(1);
    expect(second.lifecycleState).toBe("registered");
    expect(registered).toHaveLength(2);
    expect(removed).toHaveLength(1);
    expect(removed[0]?.runtimeElementId).toBe(first.runtimeElementId);
    expect(removed[0]?.lifecycleState).toBe("removed");
    expect(registry.lookup(button)).toBe(second);
  });

  it("snapshots and freezes reference hints", () => {
    const registry = new LiveDomRegistry();
    const button = mount();
    const hint: {
      source: ReferenceHint["source"];
      value: string | null;
      uncertainty: ReferenceHint["uncertainty"];
    } = { source: "id", value: "buy", uncertainty: "validated" };

    const record = registry.discover(button, registration({ referenceHint: hint }));
    hint.value = "mutated";

    expect(record.referenceHint).toEqual({
      source: "id",
      value: "buy",
      uncertainty: "validated",
    });
    expect(Object.isFrozen(record.referenceHint)).toBe(true);
  });
});

describe("LiveDomRegistry observers and teardown", () => {
  it("notifies registered, updated and removed observers and supports unsubscribe", () => {
    const registry = new LiveDomRegistry();
    const { observer, registered, updated, removed } = createObserver();
    const unsubscribe = registry.subscribe(observer);
    const button = mount();

    registry.discover(button, registration());
    registry.discover(button, registration({ candidateKind: "custom_control" }));
    const removedRecord = registry.remove(button);

    expect(registered).toHaveLength(1);
    expect(updated).toHaveLength(1);
    expect(removed).toHaveLength(1);
    expect(removedRecord?.lifecycleState).toBe("removed");
    expect(registry.lookup(button)).toBeNull();
    expect(registry.remove(button)).toBeNull();
    expect(removed).toHaveLength(1);

    unsubscribe();
    registry.discover(mount(), registration());
    expect(registered).toHaveLength(1);
  });

  it("allows duplicate subscriptions to unsubscribe independently", () => {
    const registry = new LiveDomRegistry();
    const { observer, registered } = createObserver();
    const unsubscribeFirst = registry.subscribe(observer);
    registry.subscribe(observer);

    registry.discover(mount(), registration());
    expect(registered).toHaveLength(2);

    unsubscribeFirst();
    registry.discover(mount(), registration());
    expect(registered).toHaveLength(3);
  });

  it("isolates observer errors so state and other observers stay consistent", () => {
    const registry = new LiveDomRegistry();
    const { observer, registered } = createObserver();
    registry.subscribe({
      onRegistered: () => {
        throw new Error("consumer failure");
      },
    });
    registry.subscribe(observer);
    const button = mount();

    const record = registry.discover(button, registration());

    expect(registry.lookup(button)).toBe(record);
    expect(registered).toHaveLength(1);
  });

  it("resets only the affected page and notifies removals", () => {
    const registry = new LiveDomRegistry();
    const { observer, removed } = createObserver();
    registry.subscribe(observer);
    const first = mount();
    const second = mount();
    const otherPage = mount();
    const firstRecord = registry.discover(first, registration({ pageInstanceId: "page-1" }));
    const secondRecord = registry.discover(second, registration({ pageInstanceId: "page-1" }));
    const otherRecord = registry.discover(otherPage, registration({ pageInstanceId: "page-2" }));

    registry.resetPage("page-1");

    expect(registry.lookup(first)).toBeNull();
    expect(registry.lookup(second)).toBeNull();
    expect(registry.lookup(otherPage)).toBe(otherRecord);
    expect(removed.map((record) => record.runtimeElementId)).toEqual([
      firstRecord.runtimeElementId,
      secondRecord.runtimeElementId,
    ]);
    expect(removed.every((record) => record.lifecycleState === "removed")).toBe(true);
  });

  it("stops by clearing entries and subscriptions after notifying removals", () => {
    const registry = new LiveDomRegistry();
    const { observer, registered, removed } = createObserver();
    registry.subscribe(observer);
    const first = mount();
    const second = mount();
    registry.discover(first, registration());
    registry.discover(second, registration());

    registry.stop();

    expect(registry.lookup(first)).toBeNull();
    expect(registry.lookup(second)).toBeNull();
    expect(removed).toHaveLength(2);
    expect(removed.every((record) => record.lifecycleState === "removed")).toBe(true);

    registry.discover(mount(), registration());
    expect(registered).toHaveLength(2);
  });

  it("keeps runtime ids monotonic across stop and restart", () => {
    const registry = new LiveDomRegistry();
    const button = mount();
    const first = registry.discover(button, registration());
    registry.stop();
    const second = registry.discover(button, registration());

    expect(second.runtimeElementId).not.toBe(first.runtimeElementId);
  });

  it("removes detached elements explicitly", () => {
    const registry = new LiveDomRegistry();
    const { observer, removed } = createObserver();
    registry.subscribe(observer);
    const button = mount();
    const record = registry.discover(button, registration());
    button.remove();

    expect(registry.lookup(button)).toBe(record);
    const removedRecord = registry.remove(button);

    expect(removedRecord?.runtimeElementId).toBe(record.runtimeElementId);
    expect(removed).toHaveLength(1);
    expect(registry.lookup(button)).toBeNull();
  });
});

describe("LiveDomRegistry index bounds", () => {
  it("evicts the oldest entry when maxEntries is reached", () => {
    const registry = new LiveDomRegistry({ maxEntries: 2 });
    const { observer, registered, removed } = createObserver();
    registry.subscribe(observer);
    const first = mount();
    const second = mount();
    const third = mount();

    const firstRecord = registry.discover(first, registration());
    const secondRecord = registry.discover(second, registration());
    const thirdRecord = registry.discover(third, registration());

    expect(removed).toHaveLength(1);
    expect(removed[0]?.runtimeElementId).toBe(firstRecord.runtimeElementId);
    expect(removed[0]?.lifecycleState).toBe("removed");
    expect(registry.lookup(first)).toBeNull();
    expect(registry.lookup(second)).toBe(secondRecord);
    expect(registry.lookup(third)).toBe(thirdRecord);
    expect(registered).toHaveLength(3);
  });

  it("re-registers an evicted element as a new record", () => {
    const registry = new LiveDomRegistry({ maxEntries: 1 });
    const first = mount();
    const second = mount();
    const firstRecord = registry.discover(first, registration());
    registry.discover(second, registration());

    const reRegistered = registry.discover(first, registration());

    expect(reRegistered.runtimeElementId).not.toBe(firstRecord.runtimeElementId);
    expect(reRegistered.presentationRevision).toBe(1);
    expect(registry.lookup(second)).toBeNull();
    expect(registry.lookup(first)).toBe(reRegistered);
  });

  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    "rejects invalid maxEntries %s",
    (maxEntries) => {
      let thrown: unknown;
      try {
        new LiveDomRegistry({ maxEntries });
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(CueviaError);
      expect((thrown as CueviaError).code).toBe("INVALID_CONFIG");
    },
  );

  it("uses the default entry bound", () => {
    expect(MAX_REGISTRY_ENTRIES).toBeGreaterThan(0);
    expect(new LiveDomRegistry()).toBeInstanceOf(LiveDomRegistry);
  });
});
