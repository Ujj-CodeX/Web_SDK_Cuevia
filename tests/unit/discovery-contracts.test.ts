import { describe, expectTypeOf, it } from "vitest";

import type {
  CandidateGrouper,
  CandidateSelector,
  DiscoveryComponents,
  DiscoveryMutationHandler,
  DomScanner,
  ElementRecord,
  LiveElementRegistry,
  StructuralContextExtractor,
} from "../../src/discovery";
import type { PrivacyPolicy } from "../../src/policy/privacy-policy";

describe("internal discovery boundaries", () => {
  it("exposes the six component boundaries as contracts only", () => {
    expectTypeOf<DomScanner>().toHaveProperty("scan");

    expectTypeOf<CandidateSelector>().toHaveProperty("select");
    expectTypeOf<CandidateGrouper>().toHaveProperty("group");

    expectTypeOf<StructuralContextExtractor>().toHaveProperty("extract");

    expectTypeOf<LiveElementRegistry>().toHaveProperty("discover");
    expectTypeOf<LiveElementRegistry>().toHaveProperty("lookup");
    expectTypeOf<LiveElementRegistry>().toHaveProperty("subscribe");
    expectTypeOf<LiveElementRegistry>().toHaveProperty("resetPage");
    expectTypeOf<LiveElementRegistry>().toHaveProperty("stop");

    expectTypeOf<DiscoveryMutationHandler>().toHaveProperty("start");
    expectTypeOf<DiscoveryMutationHandler>().toHaveProperty("stop");

    expectTypeOf<DiscoveryComponents["policy"]>().toEqualTypeOf<PrivacyPolicy>();
    expectTypeOf<ElementRecord["runtimeElementId"]>().toBeString();
    expectTypeOf<ElementRecord["presentationRevision"]>().toBeNumber();
  });
});
