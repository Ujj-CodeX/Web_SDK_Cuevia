import { describe, expect, it } from "vitest";

import { resolveCueviaConfig, type CueviaConfig } from "../../src/config/config";
import { CueviaError } from "../../src/core/errors";

function captureError(run: () => unknown): CueviaError {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(CueviaError);
    return error as CueviaError;
  }
  throw new Error("Expected configuration resolution to throw.");
}

describe("resolveCueviaConfig", () => {
  it("disables capture by default", () => {
    const config = resolveCueviaConfig();

    expect(config).toEqual({ capture: { enabled: false } });
    expect(Object.isFrozen(config)).toBe(true);
    expect(Object.isFrozen(config.capture)).toBe(true);
  });

  it("requires an explicit boolean opt-in", () => {
    expect(resolveCueviaConfig({ capture: { enabled: true } })).toEqual({
      capture: { enabled: true },
    });
    expect(resolveCueviaConfig({ capture: {} })).toEqual({ capture: { enabled: false } });
  });

  it("returns a snapshot that later caller mutations cannot change", () => {
    const input = { capture: { enabled: true } };
    const config = resolveCueviaConfig(input);

    input.capture.enabled = false;

    expect(config.capture.enabled).toBe(true);
  });

  it.each<[string, unknown, string]>([
    ["null", null, "plain object"],
    ["an array", [], "plain object"],
    ["a string", "capture", "plain object"],
    ["a non-object capture value", { capture: true }, "cuevia.capture"],
    ["null capture", { capture: null }, "cuevia.capture"],
    ["an array capture", { capture: [] }, "cuevia.capture"],
    ["a non-boolean enabled flag", { capture: { enabled: "true" } }, "must be a boolean"],
    ["a top-level unknown key", { capture: { enabled: true }, extra: 1 }, "cuevia.extra"],
    [
      "a nested unknown key",
      { capture: { enabled: true, maxNodes: 1 } },
      "cuevia.capture.maxNodes",
    ],
  ])("rejects %s", (_label, input, expectedMessage) => {
    const error = captureError(() => resolveCueviaConfig(input as CueviaConfig));

    expect(error.code).toBe("INVALID_CONFIG");
    expect(error.message).toContain(expectedMessage);
  });
});
