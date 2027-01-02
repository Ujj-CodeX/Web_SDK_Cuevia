import { parentElementOf } from "../policy/exclusions";
import type { PrivacyPolicy } from "../policy/privacy-policy";
import type { CandidateGrouper, CandidateSelector } from "./candidate-selector";
import type { StructuralContextExtractor } from "./context-extractor";
import type { LiveElementRegistry } from "./registry";
import type { DomScanner, ScanLimits, ScanRequest } from "./scanner";
import type { Candidate, PageInstanceId, RuntimeElementId } from "./types";

/** Provisional discovery limits until D06 benchmarks real pages. */
export const DEFAULT_DISCOVERY_LIMITS: ScanLimits = Object.freeze({
  maxElements: 2000,
  maxDepth: 32,
});

export interface DiscoveryPipelineDependencies {
  readonly policy: PrivacyPolicy;
  readonly scanner: DomScanner;
  readonly selector: CandidateSelector;
  readonly grouper: CandidateGrouper;
  readonly contextExtractor: StructuralContextExtractor;
  readonly registry: LiveElementRegistry;
}

export interface DiscoveryRequest {
  readonly root: ParentNode;
  readonly pageInstanceId: PageInstanceId;
  readonly limits?: ScanLimits;
  readonly signal?: AbortSignal;
}

export interface DiscoveryResult {
  readonly scannedElements: number;
  readonly candidateCount: number;
  readonly registeredCount: number;
  readonly truncated: boolean;
  readonly aborted: boolean;
}

function createResult(
  scannedElements: number,
  candidateCount: number,
  registeredCount: number,
  truncated: boolean,
  aborted: boolean,
): DiscoveryResult {
  return Object.freeze({
    scannedElements,
    candidateCount,
    registeredCount,
    truncated,
    aborted,
  });
}

/**
 * Composes the D02-D04 discovery components into one policy-linked operation:
 * scanner -> selector -> grouper -> context extractor -> live registry.
 *
 * - Processes scanner batches incrementally (bounded memory).
 * - Resolves parent candidate ids from the same batch first, then falls back
 *   to the nearest registered content region ancestor (subtree rescans).
 * - Reads no DOM before consent and never registers candidates whose
 *   extraction is denied by policy.
 */
export class DiscoveryPipeline {
  private readonly policy: PrivacyPolicy;
  private readonly scanner: DomScanner;
  private readonly selector: CandidateSelector;
  private readonly grouper: CandidateGrouper;
  private readonly contextExtractor: StructuralContextExtractor;
  private readonly registry: LiveElementRegistry;

  constructor(dependencies: DiscoveryPipelineDependencies) {
    this.policy = dependencies.policy;
    this.scanner = dependencies.scanner;
    this.selector = dependencies.selector;
    this.grouper = dependencies.grouper;
    this.contextExtractor = dependencies.contextExtractor;
    this.registry = dependencies.registry;
  }

  async discoverScope(request: DiscoveryRequest): Promise<DiscoveryResult> {
    const { root, pageInstanceId, signal } = request;
    const limits = request.limits ?? DEFAULT_DISCOVERY_LIMITS;

    let scannedElements = 0;
    let candidateCount = 0;
    let registeredCount = 0;
    let truncated = false;
    let aborted = false;

    if (signal?.aborted) {
      return createResult(0, 0, 0, false, true);
    }
    if (!this.policy.isCaptureAllowed().allowed) {
      return createResult(0, 0, 0, false, false);
    }

    const scanRequest: ScanRequest =
      signal === undefined
        ? { root, pageInstanceId, limits }
        : { root, pageInstanceId, limits, signal };

    for await (const batch of this.scanner.scan(scanRequest)) {
      if (signal?.aborted) {
        aborted = true;
        break;
      }

      scannedElements += batch.elements.length;
      if (batch.truncated) {
        truncated = true;
      }

      const candidates = this.selector.select(batch.elements);
      candidateCount += candidates.length;
      const grouped = this.grouper.group(candidates);

      for (const entry of grouped) {
        if (signal?.aborted) {
          aborted = true;
          break;
        }

        const context = this.contextExtractor.extract({
          candidate: entry.candidate,
          policy: this.policy,
        });
        if (context === null) {
          continue;
        }

        const parentCandidateId = this.resolveParentId(
          entry.candidate.element,
          entry.parent,
          pageInstanceId,
        );

        this.registry.discover(entry.candidate.element, {
          pageInstanceId,
          candidateKind: context.candidateKind,
          parentCandidateId,
          referenceHint: context.referenceHint,
        });
        registeredCount += 1;
      }

      if (aborted) {
        break;
      }
    }

    if (signal?.aborted) {
      aborted = true;
    }

    return createResult(scannedElements, candidateCount, registeredCount, truncated, aborted);
  }

  private resolveParentId(
    element: Element,
    groupedParent: Candidate | null,
    pageInstanceId: PageInstanceId,
  ): RuntimeElementId | null {
    if (groupedParent !== null) {
      const record = this.registry.lookup(groupedParent.element);
      if (
        record !== null &&
        record.pageInstanceId === pageInstanceId &&
        record.candidateKind === "content_region"
      ) {
        return record.runtimeElementId;
      }
    }

    let ancestor = parentElementOf(element);
    while (ancestor !== null) {
      const record = this.registry.lookup(ancestor);
      if (
        record !== null &&
        record.pageInstanceId === pageInstanceId &&
        record.candidateKind === "content_region"
      ) {
        return record.runtimeElementId;
      }
      ancestor = parentElementOf(ancestor);
    }
    return null;
  }
}
