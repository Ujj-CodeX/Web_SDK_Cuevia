import { expect, test, type Page } from "@playwright/test";

interface Probe {
  readonly mutationObservers: number;
  readonly fetches: number;
  readonly xhrOpens: number;
  readonly beacons: number;
  readonly localStorageWrites: number;
  readonly sessionStorageWrites: number;
  readonly cookieWrites: number;
  readonly listeners: number;
}

interface CueviaStatus {
  readonly state: string;
  readonly sdkVersion: string;
  readonly eventContractVersion: string;
  readonly capture: {
    readonly enabled: boolean;
    readonly consent: string;
    readonly eligible: boolean;
    readonly active: boolean;
  };
}

type StartResult =
  | { readonly started: true; readonly alreadyStarted: boolean }
  | { readonly started: false; readonly reason: string };

interface CueviaRuntimeHandle {
  start(): StartResult;
  stop(): void;
  destroy(): void;
  setConsent(status: "granted" | "denied" | "withdrawn" | "expired"): string;
  getStatus(): CueviaStatus;
}

interface CueviaGlobal {
  readonly SDK_VERSION: string;
  readonly EVENT_CONTRACT_VERSION: string;
  bootstrap(config?: { capture?: { enabled?: boolean } }): CueviaRuntimeHandle;
  getRuntime(): CueviaRuntimeHandle | undefined;
}

declare global {
  interface Window {
    __cueviaProbe?: Probe;
    Cuevia?: CueviaGlobal;
  }
}

const ZERO_PROBE: Probe = {
  mutationObservers: 0,
  fetches: 0,
  xhrOpens: 0,
  beacons: 0,
  localStorageWrites: 0,
  sessionStorageWrites: 0,
  cookieWrites: 0,
  listeners: 0,
};

const FIXTURE_PATH = "/tests/browser/fixtures/smoke.html";

/**
 * Installed before any page script. It counts the side effects a tracking SDK
 * would produce so the smoke test can prove that loading the bundle has none.
 */
const INSTALL_PROBE = `
(() => {
  const probe = {
    mutationObservers: 0,
    fetches: 0,
    xhrOpens: 0,
    beacons: 0,
    localStorageWrites: 0,
    sessionStorageWrites: 0,
    cookieWrites: 0,
    listeners: 0,
  };
  Object.defineProperty(window, "__cueviaProbe", { value: probe, configurable: true });

  const NativeMutationObserver = window.MutationObserver;
  if (typeof NativeMutationObserver === "function") {
    window.MutationObserver = class extends NativeMutationObserver {
      constructor(callback) {
        probe.mutationObservers += 1;
        super(callback);
      }
    };
  }

  if (typeof window.fetch === "function") {
    const nativeFetch = window.fetch;
    window.fetch = function (...args) {
      probe.fetches += 1;
      return nativeFetch.apply(this, args);
    };
  }

  const nativeOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (...args) {
    probe.xhrOpens += 1;
    return nativeOpen.apply(this, args);
  };

  if (navigator.sendBeacon) {
    const nativeBeacon = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = function (...args) {
      probe.beacons += 1;
      return nativeBeacon(...args);
    };
  }

  const nativeSetItem = Storage.prototype.setItem;
  Storage.prototype.setItem = function (...args) {
    if (this === window.localStorage) probe.localStorageWrites += 1;
    if (this === window.sessionStorage) probe.sessionStorageWrites += 1;
    return nativeSetItem.apply(this, args);
  };

  const cookieDescriptor = Object.getOwnPropertyDescriptor(Document.prototype, "cookie");
  if (cookieDescriptor && cookieDescriptor.get && cookieDescriptor.set) {
    Object.defineProperty(Document.prototype, "cookie", {
      configurable: true,
      get: cookieDescriptor.get,
      set(value) {
        probe.cookieWrites += 1;
        cookieDescriptor.set.call(this, value);
      },
    });
  }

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

test("loading the browser bundle exposes the API without activating tracking", async ({ page }) => {
  const sideEffects = watchSideEffects(page);

  await page.goto(FIXTURE_PATH);

  const loaded = await page.evaluate(() => {
    const api = window.Cuevia;
    return {
      apiType: typeof api,
      bootstrapType: typeof api?.bootstrap,
      version: api?.SDK_VERSION,
      contract: api?.EVENT_CONTRACT_VERSION,
      runtimeBeforeBootstrap: api?.getRuntime() === undefined,
      probe: window.__cueviaProbe,
      html: document.documentElement.outerHTML,
    };
  });

  expect(sideEffects.errors).toEqual([]);
  expect(sideEffects.requests).toEqual([]);
  expect(loaded.apiType).toBe("object");
  expect(loaded.bootstrapType).toBe("function");
  expect(loaded.version).toBe("0.1.0");
  expect(loaded.contract).toBe("1.1");
  expect(loaded.runtimeBeforeBootstrap).toBe(true);
  expect(loaded.probe).toEqual(ZERO_PROBE);

  const defaultFlow = await page.evaluate(() => {
    const api = window.Cuevia;
    if (!api) {
      throw new Error("Cuevia global is unavailable");
    }
    const runtime = api.bootstrap();
    const initial = runtime.getStatus();
    const startWithoutCapture = runtime.start();
    const repeatedHandle = api.bootstrap() === runtime;
    return {
      initial,
      startWithoutCapture,
      repeatedHandle,
      after: runtime.getStatus(),
      probe: window.__cueviaProbe,
      html: document.documentElement.outerHTML,
    };
  });

  expect(defaultFlow.initial).toEqual({
    state: "idle",
    sdkVersion: "0.1.0",
    eventContractVersion: "1.1",
    capture: {
      enabled: false,
      consent: "unknown",
      eligible: false,
      active: false,
    },
  });
  expect(defaultFlow.startWithoutCapture).toEqual({
    started: false,
    reason: "capture_disabled",
  });
  expect(defaultFlow.repeatedHandle).toBe(true);
  expect(defaultFlow.after.state).toBe("idle");
  expect(defaultFlow.after.capture).toEqual({
    enabled: false,
    consent: "unknown",
    eligible: false,
    active: false,
  });
  expect(defaultFlow.probe).toEqual(ZERO_PROBE);
  expect(defaultFlow.html).toBe(loaded.html);
  expect(sideEffects.errors).toEqual([]);
  expect(sideEffects.requests).toEqual([]);
});

test("capture stays inactive without consent and stops when consent is withdrawn", async ({
  page,
}) => {
  const sideEffects = watchSideEffects(page);

  await page.goto(FIXTURE_PATH);

  const flow = await page.evaluate(() => {
    const api = window.Cuevia;
    if (!api) {
      throw new Error("Cuevia global is unavailable");
    }

    const runtime = api.bootstrap({ capture: { enabled: true } });
    const blocked = runtime.start();
    runtime.setConsent("granted");
    const started = runtime.start();
    const repeated = runtime.start();
    const running = runtime.getStatus();
    runtime.setConsent("withdrawn");
    const stopped = runtime.getStatus();
    const blockedAgain = runtime.start();
    runtime.setConsent("granted");
    const restarted = runtime.start();
    runtime.stop();
    const afterStop = runtime.getStatus();
    runtime.destroy();
    const destroyed = runtime.getStatus();
    const startAfterDestroy = runtime.start();
    const replacement = api.bootstrap({ capture: { enabled: true } });
    const replacementStatus = replacement.getStatus();
    replacement.destroy();

    return {
      blocked,
      started,
      repeated,
      running,
      stopped,
      blockedAgain,
      restarted,
      afterStop,
      destroyed,
      startAfterDestroy,
      replacementIsNew: replacement !== runtime,
      replacementStatus,
      probe: window.__cueviaProbe,
    };
  });

  expect(flow.blocked).toEqual({ started: false, reason: "consent_required" });
  expect(flow.started).toEqual({ started: true, alreadyStarted: false });
  expect(flow.repeated).toEqual({ started: true, alreadyStarted: true });
  expect(flow.running).toEqual({
    state: "started",
    sdkVersion: "0.1.0",
    eventContractVersion: "1.1",
    capture: {
      enabled: true,
      consent: "granted",
      eligible: true,
      active: true,
    },
  });
  expect(flow.stopped).toEqual({
    state: "stopped",
    sdkVersion: "0.1.0",
    eventContractVersion: "1.1",
    capture: {
      enabled: true,
      consent: "withdrawn",
      eligible: false,
      active: false,
    },
  });
  expect(flow.blockedAgain).toEqual({ started: false, reason: "consent_required" });
  expect(flow.restarted).toEqual({ started: true, alreadyStarted: false });
  expect(flow.afterStop.state).toBe("stopped");
  expect(flow.destroyed).toEqual({
    state: "destroyed",
    sdkVersion: "0.1.0",
    eventContractVersion: "1.1",
    capture: {
      enabled: true,
      consent: "unknown",
      eligible: false,
      active: false,
    },
  });
  expect(flow.startAfterDestroy).toEqual({ started: false, reason: "destroyed" });
  expect(flow.replacementIsNew).toBe(true);
  expect(flow.replacementStatus.state).toBe("idle");
  expect(flow.probe).toEqual({ ...ZERO_PROBE, mutationObservers: 2 });
  expect(sideEffects.errors).toEqual([]);
  expect(sideEffects.requests).toEqual([]);
});
