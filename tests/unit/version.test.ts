import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { EVENT_CONTRACT_VERSION, SDK_VERSION } from "../../src/version";

interface PackageManifest {
  readonly version: string;
}

describe("versioning", () => {
  it("keeps SDK_VERSION aligned with package.json", () => {
    const manifest = JSON.parse(
      readFileSync(resolve(process.cwd(), "package.json"), "utf8"),
    ) as PackageManifest;

    expect(SDK_VERSION).toBe(manifest.version);
  });

  it("pins the existing public event contract at v1.1", () => {
    expect(EVENT_CONTRACT_VERSION).toBe("1.1");
  });
});
