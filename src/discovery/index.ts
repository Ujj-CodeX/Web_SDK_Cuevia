import type { PrivacyPolicy } from "../policy/privacy-policy";
import type { CandidateGrouper, CandidateSelector } from "./candidate-selector";
import type { StructuralContextExtractor } from "./context-extractor";
import type { DiscoveryMutationHandler } from "./mutation-handler";
import type { LiveElementRegistry } from "./registry";
import type { DomScanner } from "./scanner";

export type {
  Candidate,
  CandidateKind,
  ElementRecord,
  PageInstanceId,
  ReferenceHint,
  ReferenceHintSource,
  ReferenceHintUncertainty,
  RegistryLifecycleState,
  RuntimeElementId,
} from "./types";
export type { DomScanner, ScanBatch, ScanLimits, ScanRequest } from "./scanner";
export type { CandidateGrouper, CandidateSelector, GroupedCandidate } from "./candidate-selector";
export type {
  ExtractionRequest,
  StructuralContext,
  StructuralContextExtractor,
} from "./context-extractor";
export type {
  ElementRegistration,
  LiveElementRegistry,
  RegistryObserver,
  Unsubscribe,
} from "./registry";
export type { DiscoveryMutationHandler } from "./mutation-handler";

/**
 * Composition boundary for the discovery modules built in D02-D05. D01 defines
 * the contracts only and does not construct or start any implementation.
 */
export interface DiscoveryComponents {
  readonly scanner: DomScanner;
  readonly selector: CandidateSelector;
  readonly grouper: CandidateGrouper;
  readonly contextExtractor: StructuralContextExtractor;
  readonly registry: LiveElementRegistry;
  readonly mutationHandler: DiscoveryMutationHandler;
  readonly policy: PrivacyPolicy;
}
