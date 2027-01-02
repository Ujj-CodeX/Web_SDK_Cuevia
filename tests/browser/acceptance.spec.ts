import { expect, test, type Page } from "@playwright/test";

interface Probe {
  mutationObservers: number;
  mutationDisconnects: number;
  listeners: number;
  fetches: number;
  storageWrites: number;
}

interface ElementRecord {
  readonly runtimeElementId: string;
  readonly pageInstanceId: string;
  readonly presentationRevision: number;
  readonly candidateKind: string;
  readonly parentCandidateId: string | null;
  readonly referenceHint: {
    readonly source: string;
    readonly value: string | null;
    readonly uncertainty: string;
  } | null;
  readonly lifecycleState: string;
}

type StartResult =
  | { readonly started: true; readonly alreadyStarted: boolean }
  | { readonly started: false; readonly reason: string };

interface CueviaRuntimeHandle {
  start(): StartResult;
  stop(): void;
  destroy(): void;
  setConsent(status: "granted" | "denied" | "withdrawn" | "expired"): string;
  getStatus(): {
    readonly state: string;
    readonly capture: {
      readonly enabled: boolean;
      readonly consent: string;
      readonly eligible: boolean;
      readonly active: boolean;
    };
  };
  discoverTarget(target: Element): Promise<ElementRecord | null>;
}

interface CueviaGlobal {
  bootstrap(config?: { capture?: { enabled?: boolean } }): CueviaRuntimeHandle;
  getRuntime(): CueviaRuntimeHandle | undefined;
  readonly SDK_VERSION: string;
}

const FIXTURE_PATH = "/tests/browser/fixtures/acceptance.html";
const ZERO_PROBE: Probe = {
  mutationObservers: 0,
  mutationDisconnects: 0,
  listeners: 0,
  fetches: 0,
  storageWrites: 0,
};

const INSTALL_PROBE = `
(() => {
  const probe = {
    mutationObservers: 0,
    mutationDisconnects: 0,
    listeners: 0,
    fetches: 0,
    storageWrites: 0,
  };
  Object.defineProperty(window, "__cueviaProbe", { value: probe, configurable: true });

  const NativeObserver = window.MutationObserver;
  window.MutationObserver = class extends NativeObserver {
    constructor(callback) {
      probe.mutationObservers += 1;
      super(callback);
    }
    disconnect() {
      probe.mutationDisconnects += 1;
      return super.disconnect();
    }
  };

  const nativeFetch = window.fetch;
  window.fetch = function (...args) {
    probe.fetches += 1;
    return nativeFetch.apply(this, args);
  };

  const nativeSetItem = Storage.prototype.setItem;
  Storage.prototype.setItem = function (...args) {
    probe.storageWrites += 1;
    return nativeSetItem.apply(this, args);
  };

  const nativeAddEventListener = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (...args) {
    probe.listeners += 1;
    return nativeAddEventListener.apply(this, args);
  };
})();
`;

function watchSideEffects(page: Page): { requests: string[]; errors: string[] } {
  const requests: string[] = [];
  const errors: string[] = [];
  page.on("request", (request) => {
    const type = request.resourceType();
    if (type !== "document" && type !== "script") {
      requests.push(`${type} ${request.url()}`);
    }
  });
  page.on("pageerror", (error) => {
    errors.push(error.message);
  });
  return { requests, errors };
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript({ content: INSTALL_PROBE });
});

test("browser acceptance: consent gating, static page and safe teardown", async ({ page }) => {
  const sideEffects = watchSideEffects(page);
  await page.goto(FIXTURE_PATH);

  const initial = await page.evaluate(() => {
    const cuevia = (window as unknown as { readonly Cuevia: CueviaGlobal }).Cuevia;
    const probe = (window as unknown as { readonly __cueviaProbe: Probe }).__cueviaProbe;
    return {
      probe: { ...probe },
      runtimeBefore: cuevia.getRuntime() === undefined,
      html: document.documentElement.outerHTML,
    };
  });
  expect(initial.runtimeBefore).toBe(true);
  expect(initial.probe).toEqual(ZERO_PROBE);

  const flow = await page.evaluate(async () => {
    const cuevia = (window as unknown as { readonly Cuevia: CueviaGlobal }).Cuevia;
    const readProbe = (): Probe => ({
      ...(window as unknown as { readonly __cueviaProbe: Probe }).__cueviaProbe,
    });
    const runtime = cuevia.bootstrap({ capture: { enabled: true } });
    const blocked = runtime.start();
    const beforeConsent = await runtime.discoverTarget(document.getElementById("buy-button")!);
    const probeBeforeConsent = readProbe();
    runtime.setConsent("granted");
    const started = runtime.start();
    const repeated = runtime.start();
    const active = runtime.getStatus().capture.active;
    await new Promise((resolve) => setTimeout(resolve, 100));

    const linkRecord = await runtime.discoverTarget(document.querySelector(".product-link")!);
    const articleRecord = await runtime.discoverTarget(document.getElementById("featured")!);
    const mainRecord = await runtime.discoverTarget(document.getElementById("page")!);
    const imageRecord = await runtime.discoverTarget(document.getElementById("product-image")!);
    const excludedRecord = await runtime.discoverTarget(document.getElementById("secret-button")!);
    const inputRecord = await runtime.discoverTarget(document.getElementById("email-input")!);
    const probeAfterStart = readProbe();

    runtime.stop();
    const afterStop = {
      active: runtime.getStatus().capture.active,
      record: await runtime.discoverTarget(document.querySelector(".product-link")!),
    };
    const probeAfterStop = readProbe();
    runtime.destroy();
    return {
      blocked,
      beforeConsent,
      probeBeforeConsent,
      started,
      repeated,
      active,
      linkRecord,
      articleRecord,
      mainRecord,
      imageRecord,
      excludedRecord,
      inputRecord,
      probeAfterStart,
      afterStop,
      probeAfterStop,
      html: document.documentElement.outerHTML,
    };
  });

  expect(flow.blocked).toEqual({ started: false, reason: "consent_required" });
  expect(flow.beforeConsent).toBeNull();
  expect(flow.probeBeforeConsent).toEqual(ZERO_PROBE);
  expect(flow.started).toEqual({ started: true, alreadyStarted: false });
  expect(flow.repeated).toEqual({ started: true, alreadyStarted: true });
  expect(flow.active).toBe(true);
  expect(flow.linkRecord?.candidateKind).toBe("interactive");
  expect(flow.linkRecord?.referenceHint).toEqual({
    source: "href",
    value: "/products/headphones",
    uncertainty: "validated",
  });
  expect(flow.articleRecord?.parentCandidateId).toBe(flow.mainRecord?.runtimeElementId);
  expect(flow.linkRecord?.parentCandidateId).toBe(flow.articleRecord?.runtimeElementId);
  expect(flow.imageRecord?.candidateKind).toBe("media");
  expect(flow.imageRecord?.parentCandidateId).toBe(flow.articleRecord?.runtimeElementId);
  expect(flow.excludedRecord).toBeNull();
  expect(flow.inputRecord).toBeNull();
  expect(flow.probeAfterStart).toEqual({
    ...ZERO_PROBE,
    mutationObservers: 1,
  });
  expect(flow.afterStop).toEqual({ active: false, record: null });
  expect(flow.probeAfterStop).toEqual({
    ...ZERO_PROBE,
    mutationObservers: 1,
    mutationDisconnects: 1,
  });
  expect(flow.html).toBe(initial.html);
  expect(sideEffects.errors).toEqual([]);
  expect(sideEffects.requests).toEqual([]);
});

test("browser acceptance: dynamic rendering and virtualized element recycling", async ({
  page,
}) => {
  await page.goto(FIXTURE_PATH);
  const result = await page.evaluate(async () => {
    const wait = (ms = 30) => new Promise<void>((resolve) => setTimeout(resolve, ms));
    const cuevia = (window as unknown as { readonly Cuevia: CueviaGlobal }).Cuevia;
    const runtime = cuevia.bootstrap({ capture: { enabled: true } });
    runtime.setConsent("granted");
    runtime.start();

    const spaRoot = document.getElementById("spa-root")!;
    spaRoot.innerHTML = `
      <section id="list-a"><button id="slot-1" type="button">Item 1</button></section>
      <section id="list-b"></section>
    `;
    await wait(60);

    const slot = document.getElementById("slot-1")!;
    const sectionB = document.getElementById("list-b")!;
    const initial = await runtime.discoverTarget(slot);
    const sectionBRecord = await runtime.discoverTarget(sectionB);

    slot.id = "slot-2";
    let recycled = await runtime.discoverTarget(slot);
    for (let attempt = 0; attempt < 50 && recycled?.presentationRevision !== 2; attempt += 1) {
      await wait(20);
      recycled = await runtime.discoverTarget(slot);
    }

    sectionB.append(slot);
    let moved = await runtime.discoverTarget(slot);
    for (
      let attempt = 0;
      attempt < 50 && moved?.parentCandidateId !== sectionBRecord?.runtimeElementId;
      attempt += 1
    ) {
      await wait(20);
      moved = await runtime.discoverTarget(slot);
    }

    slot.id = "user@example.com";
    let ambiguous = await runtime.discoverTarget(slot);
    for (
      let attempt = 0;
      attempt < 50 && ambiguous?.referenceHint?.source !== "unknown";
      attempt += 1
    ) {
      await wait(20);
      ambiguous = await runtime.discoverTarget(slot);
    }

    slot.remove();
    await wait(60);
    const detached = await runtime.discoverTarget(slot);
    sectionB.append(slot);
    await wait(60);
    const readded = await runtime.discoverTarget(slot);

    const added = document.createElement("button");
    added.id = "added";
    added.type = "button";
    sectionB.append(added);
    await wait(60);
    const addedRecord = await runtime.discoverTarget(added);

    return {
      initial,
      sectionBRecord,
      recycled,
      moved,
      ambiguous,
      detached,
      readded,
      addedRecord,
    };
  });

  expect(result.initial).not.toBeNull();
  expect(result.recycled?.runtimeElementId).toBe(result.initial?.runtimeElementId);
  expect(result.recycled?.presentationRevision).toBe(2);
  expect(result.recycled?.referenceHint).toEqual({
    source: "id",
    value: "slot-2",
    uncertainty: "validated",
  });
  expect(result.moved?.runtimeElementId).toBe(result.initial?.runtimeElementId);
  expect(result.moved?.parentCandidateId).toBe(result.sectionBRecord?.runtimeElementId);
  expect(result.moved?.presentationRevision).toBe(3);
  expect(result.ambiguous?.runtimeElementId).toBe(result.initial?.runtimeElementId);
  expect(result.ambiguous?.presentationRevision).toBe(4);
  expect(result.ambiguous?.referenceHint).toEqual({
    source: "unknown",
    value: null,
    uncertainty: "unknown",
  });
  expect(result.detached).toBeNull();
  expect(result.readded?.runtimeElementId).not.toBe(result.initial?.runtimeElementId);
  expect(result.addedRecord?.parentCandidateId).toBe(result.sectionBRecord?.runtimeElementId);
});

test("browser acceptance: SPA-style rendering and restart keep page boundaries", async ({
  page,
}) => {
  await page.goto(FIXTURE_PATH);
  const result = await page.evaluate(async () => {
    const wait = (ms = 60) => new Promise<void>((resolve) => setTimeout(resolve, ms));
    const cuevia = (window as unknown as { readonly Cuevia: CueviaGlobal }).Cuevia;
    const runtime = cuevia.bootstrap({ capture: { enabled: true } });
    runtime.setConsent("granted");
    runtime.start();

    const spaRoot = document.getElementById("spa-root")!;
    spaRoot.innerHTML = '<section><button id="first" type="button">First</button></section>';
    await wait();
    const firstButton = document.getElementById("first")!;
    const firstRecord = await runtime.discoverTarget(firstButton);

    spaRoot.innerHTML = '<section><button id="second" type="button">Second</button></section>';
    await wait();
    const detachedFirst = await runtime.discoverTarget(firstButton);
    const secondButton = document.getElementById("second")!;
    const secondRecord = await runtime.discoverTarget(secondButton);

    runtime.stop();
    const startedAgain = runtime.start();
    await wait();
    const restarted = await runtime.discoverTarget(secondButton);

    return { firstRecord, detachedFirst, secondRecord, startedAgain, restarted };
  });

  expect(result.firstRecord).not.toBeNull();
  expect(result.firstRecord?.pageInstanceId).toBe("page-1");
  expect(result.detachedFirst).toBeNull();
  expect(result.secondRecord).not.toBeNull();
  expect(result.startedAgain).toEqual({ started: true, alreadyStarted: false });
  expect(result.restarted?.runtimeElementId).not.toBe(result.secondRecord?.runtimeElementId);
  expect(result.restarted?.pageInstanceId).toBe("page-2");
});

test("browser acceptance: on-demand concurrent lookup and ambiguous references", async ({
  page,
}) => {
  await page.goto(FIXTURE_PATH);
  const result = await page.evaluate(async () => {
    const cuevia = (window as unknown as { readonly Cuevia: CueviaGlobal }).Cuevia;
    const runtime = cuevia.bootstrap({ capture: { enabled: true } });
    runtime.setConsent("granted");
    runtime.start();

    const button = document.getElementById("search-button")!;
    const firstPromise = runtime.discoverTarget(button);
    const secondPromise = runtime.discoverTarget(button);
    const samePromise = firstPromise === secondPromise;
    const [firstRecord, secondRecord] = await Promise.all([firstPromise, secondPromise]);

    const plainText = document.querySelector("#featured .plain-text")!;
    const plainRecord = await runtime.discoverTarget(plainText);

    const holder = document.createElement("div");
    holder.innerHTML =
      '<section><button id="dup" type="button">A</button><button id="dup" type="button">B</button></section>';
    document.body.append(holder);
    await new Promise((resolve) => setTimeout(resolve, 60));
    const duplicates = Array.from(holder.querySelectorAll<HTMLButtonElement>('button[id="dup"]'));
    const [dupA, dupB] = duplicates;
    if (dupA === undefined || dupB === undefined) {
      throw new Error("Missing duplicate id buttons");
    }
    const aRecord = await runtime.discoverTarget(dupA);
    const bRecord = await runtime.discoverTarget(dupB);

    return {
      samePromise,
      sameRecord: firstRecord === secondRecord,
      firstRecord,
      plainRecord,
      aRecord,
      bRecord,
    };
  });

  expect(result.samePromise).toBe(true);
  expect(result.sameRecord).toBe(true);
  expect(result.firstRecord).not.toBeNull();
  expect(result.firstRecord?.referenceHint).toEqual({
    source: "id",
    value: "search-button",
    uncertainty: "validated",
  });
  expect(result.plainRecord).toBeNull();
  for (const record of [result.aRecord, result.bRecord]) {
    expect(record?.referenceHint).toEqual({
      source: "unknown",
      value: null,
      uncertainty: "unknown",
    });
  }
  expect(result.aRecord?.runtimeElementId).not.toBe(result.bRecord?.runtimeElementId);
  expect(result.aRecord?.runtimeElementId).not.toBe("dup");
});

test("browser acceptance: repeated init/teardown and consent withdrawal clean up observers", async ({
  page,
}) => {
  const sideEffects = watchSideEffects(page);
  await page.goto(FIXTURE_PATH);
  const result = await page.evaluate(async () => {
    const wait = (ms = 60) => new Promise<void>((resolve) => setTimeout(resolve, ms));
    const cuevia = (window as unknown as { readonly Cuevia: CueviaGlobal }).Cuevia;
    const readProbe = (): Probe => ({
      ...(window as unknown as { readonly __cueviaProbe: Probe }).__cueviaProbe,
    });
    const runtime = cuevia.bootstrap({ capture: { enabled: true } });
    runtime.setConsent("granted");
    runtime.start();
    runtime.start();
    await wait();
    const afterFirstStart = readProbe();

    runtime.setConsent("withdrawn");
    const afterWithdraw = {
      state: runtime.getStatus().state,
      active: runtime.getStatus().capture.active,
      record: await runtime.discoverTarget(document.getElementById("buy-button")!),
      probe: readProbe(),
    };

    runtime.setConsent("granted");
    runtime.start();
    await wait();
    const afterRestart = readProbe();

    runtime.stop();
    runtime.destroy();
    const afterDestroy = {
      active: runtime.getStatus().capture.active,
      probe: readProbe(),
    };

    const replacement = cuevia.bootstrap({ capture: { enabled: true } });
    const replacementStatus = replacement.getStatus();
    replacement.destroy();

    return { afterFirstStart, afterWithdraw, afterRestart, afterDestroy, replacementStatus };
  });

  expect(result.afterFirstStart).toEqual({ ...ZERO_PROBE, mutationObservers: 1 });
  expect(result.afterWithdraw.state).toBe("stopped");
  expect(result.afterWithdraw.active).toBe(false);
  expect(result.afterWithdraw.record).toBeNull();
  expect(result.afterWithdraw.probe).toEqual({
    ...ZERO_PROBE,
    mutationObservers: 1,
    mutationDisconnects: 1,
  });
  expect(result.afterRestart).toEqual({
    ...ZERO_PROBE,
    mutationObservers: 2,
    mutationDisconnects: 1,
  });
  expect(result.afterDestroy.active).toBe(false);
  expect(result.afterDestroy.probe).toEqual({
    ...ZERO_PROBE,
    mutationObservers: 2,
    mutationDisconnects: 2,
  });
  expect(result.replacementStatus.state).toBe("idle");
  expect(sideEffects.errors).toEqual([]);
  expect(sideEffects.requests).toEqual([]);
});
