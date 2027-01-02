import { afterEach, describe, expect, it, vi } from "vitest";

import type { CueviaConfig } from "../../src/config/config";
import { bootstrap, getRuntime } from "../../src/core/bootstrap";
import { CueviaError } from "../../src/core/errors";
import { createCueviaRuntime, type CueviaRuntime } from "../../src/core/runtime";
import type { ConsentStatus } from "../../src/policy/consent";

const createdRuntimes: CueviaRuntime[] = [];

afterEach(() => {
  for (const runtime of createdRuntimes) {
    runtime.destroy();
  }
  createdRuntimes.length = 0;
  vi.unstubAllGlobals();
  getRuntime()?.destroy();
  document.body.replaceChildren();
});

function createRuntime(config?: CueviaConfig): CueviaRuntime {
  const runtime = createCueviaRuntime(config, document);
  createdRuntimes.push(runtime);
  return runtime;
}

async function flushAsyncWork(): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

function captureError(run: () => unknown): CueviaError {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(CueviaError);
    return error as CueviaError;
  }
  throw new Error("Expected the runtime call to throw.");
}

describe("bootstrap", () => {
  it("creates one idle runtime per document and returns it idempotently", () => {
    const runtime = bootstrap();

    expect(getRuntime()).toBe(runtime);
    expect(bootstrap()).toBe(runtime);
    expect(runtime.state).toBe("idle");
    expect(runtime.getStatus()).toEqual({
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
  });

  it("returns the same runtime when the same explicit configuration is repeated", () => {
    const runtime = bootstrap({ capture: { enabled: true } });

    expect(bootstrap({ capture: { enabled: true } })).toBe(runtime);
  });

  it("rejects a conflicting configuration instead of changing safety settings", () => {
    const runtime = bootstrap();

    const error = captureError(() => bootstrap({ capture: { enabled: true } }));

    expect(error.code).toBe("CONFIG_CONFLICT");
    expect(getRuntime()).toBe(runtime);
    expect(runtime.config.capture.enabled).toBe(false);
  });

  it("keeps separate runtimes for separate documents", () => {
    const primary = bootstrap();
    const otherDocument = document.implementation.createHTMLDocument("other");
    vi.stubGlobal("document", otherDocument);

    const secondary = bootstrap();

    expect(secondary).not.toBe(primary);
    expect(bootstrap()).toBe(secondary);
    expect(getRuntime()).toBe(secondary);

    secondary.destroy();
    expect(getRuntime()).toBeUndefined();

    vi.unstubAllGlobals();
    expect(getRuntime()).toBe(primary);
  });

  it("releases the document binding on destroy so a fresh runtime can bootstrap", () => {
    const first = bootstrap();
    first.destroy();

    expect(getRuntime()).toBeUndefined();

    const second = bootstrap();

    expect(second).not.toBe(first);
    expect(second.state).toBe("idle");
  });

  it("returns an isolated runtime without a DOM instead of throwing", () => {
    const first = createCueviaRuntime({ capture: { enabled: true } }, null);
    const second = createCueviaRuntime({ capture: { enabled: true } }, null);
    first.setConsent("granted");

    expect(second).not.toBe(first);
    expect(first.start()).toEqual({ started: false, reason: "no_document" });
    expect(first.state).toBe("idle");
  });
});

describe("runtime lifecycle", () => {
  it("cannot start when capture is not enabled, even after consent is granted", () => {
    const runtime = createRuntime();
    runtime.setConsent("granted");

    expect(runtime.start()).toEqual({ started: false, reason: "capture_disabled" });
    expect(runtime.state).toBe("idle");
    expect(runtime.getStatus().capture).toEqual({
      enabled: false,
      consent: "granted",
      eligible: false,
      active: false,
    });
  });

  it("cannot start capture when enabled but consent is unknown", () => {
    const runtime = createRuntime({ capture: { enabled: true } });

    expect(runtime.start()).toEqual({ started: false, reason: "consent_required" });
    expect(runtime.state).toBe("idle");
    expect(runtime.getStatus().capture).toEqual({
      enabled: true,
      consent: "unknown",
      eligible: false,
      active: false,
    });
  });

  it("starts and activates discovery when capture is enabled and consent is granted", () => {
    const runtime = createRuntime({ capture: { enabled: true } });
    runtime.setConsent("granted");

    expect(runtime.getStatus().capture.eligible).toBe(true);
    expect(runtime.start()).toEqual({ started: true, alreadyStarted: false });
    expect(runtime.state).toBe("started");
    expect(runtime.getStatus().capture.active).toBe(true);

    expect(runtime.start()).toEqual({ started: true, alreadyStarted: true });
    expect(runtime.state).toBe("started");
  });

  it.each<ConsentStatus>(["denied", "withdrawn", "expired"])(
    "stops an active runtime when consent becomes %s",
    (status) => {
      const runtime = createRuntime({ capture: { enabled: true } });
      runtime.setConsent("granted");
      runtime.start();

      expect(runtime.setConsent(status)).toBe(status);

      expect(runtime.state).toBe("stopped");
      expect(runtime.start()).toEqual({ started: false, reason: "consent_required" });
    },
  );

  it("requires an explicit start after consent is re-granted", () => {
    const runtime = createRuntime({ capture: { enabled: true } });
    runtime.setConsent("granted");
    runtime.start();
    runtime.setConsent("withdrawn");

    runtime.setConsent("granted");

    expect(runtime.state).toBe("stopped");
    expect(runtime.start()).toEqual({ started: true, alreadyStarted: false });
    expect(runtime.state).toBe("started");
  });

  it("supports idempotent stop and restart while not destroyed", () => {
    const runtime = createRuntime({ capture: { enabled: true } });
    runtime.setConsent("granted");

    runtime.stop();
    expect(runtime.state).toBe("stopped");
    runtime.stop();
    expect(runtime.state).toBe("stopped");

    expect(runtime.start()).toEqual({ started: true, alreadyStarted: false });
    runtime.stop();
    expect(runtime.state).toBe("stopped");
  });

  it("destroys terminally and clears transient consent state", () => {
    const runtime = createRuntime({ capture: { enabled: true } });
    runtime.setConsent("granted");
    runtime.start();

    runtime.destroy();

    expect(runtime.state).toBe("destroyed");
    expect(runtime.consent).toBe("unknown");
    expect(runtime.getStatus().capture).toEqual({
      enabled: true,
      consent: "unknown",
      eligible: false,
      active: false,
    });
    expect(runtime.start()).toEqual({ started: false, reason: "destroyed" });
    expect(runtime.setConsent("granted")).toBe("unknown");
    expect(runtime.consent).toBe("unknown");

    runtime.stop();
    runtime.destroy();
    expect(runtime.state).toBe("destroyed");
  });

  it("rejects invalid consent statuses", () => {
    const runtime = createRuntime();
    const error = captureError(() => runtime.setConsent("unknown" as unknown as ConsentStatus));

    expect(error.code).toBe("INVALID_CONSENT_STATUS");
    expect(runtime.consent).toBe("unknown");
  });

  it("returns frozen status snapshots", () => {
    const runtime = createRuntime();
    const status = runtime.getStatus();

    expect(Object.isFrozen(status)).toBe(true);
    expect(Object.isFrozen(status.capture)).toBe(true);
  });
});

describe("runtime discovery wiring", () => {
  it("discovers on demand while started and clears records on stop", async () => {
    const button = document.createElement("button");
    button.id = "buy";
    document.body.append(button);
    const runtime = createRuntime({ capture: { enabled: true } });
    runtime.setConsent("granted");

    expect(await runtime.discoverTarget(button)).toBeNull();

    runtime.start();
    const first = await runtime.discoverTarget(button);
    expect(first).not.toBeNull();
    expect(first?.referenceHint).toEqual({
      source: "id",
      value: "buy",
      uncertainty: "validated",
    });
    await flushAsyncWork();
    expect(await runtime.discoverTarget(button)).toBe(first);

    runtime.stop();
    expect(runtime.getStatus().capture.active).toBe(false);
    expect(await runtime.discoverTarget(button)).toBeNull();

    runtime.start();
    const second = await runtime.discoverTarget(button);
    expect(second?.runtimeElementId).not.toBe(first?.runtimeElementId);
  });

  it("returns null for non-candidate targets and non-started runtimes", async () => {
    const wrapper = document.createElement("div");
    document.body.append(wrapper);
    const runtime = createRuntime({ capture: { enabled: true } });
    runtime.setConsent("granted");

    expect(await runtime.discoverTarget(wrapper)).toBeNull();

    runtime.start();
    expect(await runtime.discoverTarget(wrapper)).toBeNull();
  });

  it("deduplicates concurrent on-demand lookups for the same target", async () => {
    const button = document.createElement("button");
    document.body.append(button);
    const runtime = createRuntime({ capture: { enabled: true } });
    runtime.setConsent("granted");
    runtime.start();

    const first = runtime.discoverTarget(button);
    const second = runtime.discoverTarget(button);
    expect(first).toBe(second);

    const [firstRecord, secondRecord] = await Promise.all([first, second]);
    expect(firstRecord).not.toBeNull();
    expect(secondRecord).toBe(firstRecord);
  });

  it("registers an on-demand target before the initial scan completes", async () => {
    const button = document.createElement("button");
    button.id = "buy";
    document.body.append(button);
    const runtime = createRuntime({ capture: { enabled: true } });
    runtime.setConsent("granted");
    runtime.start();

    const onDemand = await runtime.discoverTarget(button);
    await flushAsyncWork();
    const afterInitialScan = await runtime.discoverTarget(button);

    expect(onDemand).not.toBeNull();
    expect(afterInitialScan).toBe(onDemand);
    expect(afterInitialScan?.presentationRevision).toBe(1);
  });

  it("tears down discovery when consent is withdrawn", async () => {
    const button = document.createElement("button");
    document.body.append(button);
    const runtime = createRuntime({ capture: { enabled: true } });
    runtime.setConsent("granted");
    runtime.start();
    expect(await runtime.discoverTarget(button)).not.toBeNull();

    runtime.setConsent("withdrawn");

    expect(runtime.state).toBe("stopped");
    expect(runtime.getStatus().capture.active).toBe(false);
    expect(await runtime.discoverTarget(button)).toBeNull();
  });
});
