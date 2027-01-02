import { describe, expect, it } from "vitest";

import * as publicApi from "../../src/index";

describe("public API surface", () => {
  it("exports only runtime, configuration, error and version foundations in D01", () => {
    expect(Object.keys(publicApi).sort()).toEqual([
      "CueviaError",
      "EVENT_CONTRACT_VERSION",
      "SDK_VERSION",
      "bootstrap",
      "getRuntime",
      "resolveCueviaConfig",
    ]);
  });
});
