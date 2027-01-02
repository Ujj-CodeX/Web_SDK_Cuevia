import { CueviaError } from "../core/errors";
import { parentElementOf } from "../policy/exclusions";
import type { PrivacyPolicy } from "../policy/privacy-policy";
import type { CandidateGrouper, CandidateSelector } from "./candidate-selector";
import type { StructuralContextExtractor } from "./context-extractor";
import type { LiveElementRegistry } from "./registry";
import type { DomScanner, ScanLimits, ScanRequest } from "./scanner";
import type { Candidate, ElementRecord, PageInstanceId, RuntimeElementId } from "./types";

/** Provisional discovery limits until D06 benchmarks real pages. */
export const DEFAULT_DISCOVERY_LIMITS: ScanLimits = Object.freeze({
  maxElements: 2000,
  maxDepth: 32,
});

/** Provisional on-demand ancestor depth inspection bound until D06 benchmarks. */
export const DEFAULT_ON_DEMAND_ANCESTRY_DEPTH = 4;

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

export interface OnDemandDiscoveryRequest {
  readonly target: Element;
  readonly pageInstanceId: PageInstanceId;
  readonly maxAncestryDepth?: number;
  readonly signal?: AbortSignal;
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

      const registered = this.registerElements(batch.elements, pageInstanceId, signal);
      candidateCount += registered.candidateCount;
      registeredCount += registered.registeredCount;
      if (registered.aborted) {
        aborted = true;
        break;
      }
    }

    if (signal?.aborted) {
      aborted = true;
    }

    return createResult(scannedElements, candidateCount, registeredCount, truncated, aborted);
  }

  /**
   * On-demand discovery for a permitted interaction target.
   *
   * Returns the existing record when registered; otherwise inspects the target
   * and a bounded ancestor chain (no subtree scan) and registers any permitted
   * candidates along it. Returns the target record only when the target itself
   * becomes a registered candidate.
   */
  discoverTarget(request: OnDemandDiscoveryRequest): Promise<ElementRecord | null> {
    return Promise.resolve(this.discoverTargetNow(request));
  }

  private discoverTargetNow(request: OnDemandDiscoveryRequest): ElementRecord | null {
    const { target, pageInstanceId, signal } = request;
    if (signal?.aborted) {
      return null;
    }
    if (!this.policy.isCaptureAllowed().allowed) {
      return null;
    }
    if (!target.isConnected) {
      return null;
    }

    const existing = this.registry.lookup(target);
    if (existing !== null && existing.pageInstanceId === pageInstanceId) {
      return existing;
    }

    const maxAncestryDepth = request.maxAncestryDepth ?? DEFAULT_ON_DEMAND_ANCESTRY_DEPTH;
    if (!Number.isInteger(maxAncestryDepth) || maxAncestryDepth < 0) {
      throw new CueviaError(
        "INVALID_CONFIG",
        "On-demand ancestry depth must be a non-negative integer.",
      );
    }

    const chain: Element[] = [];
    let current: Element | null = target;
    let level = 0;
    while (current !== null && level <= maxAncestryDepth) {
      chain.push(current);
      current = parentElementOf(current);
      level += 1;
    }
    chain.reverse();

    const result = this.registerElements(chain, pageInstanceId, signal);
    if (result.aborted) {
      return null;
    }
    return this.registry.lookup(target);
  }

  private registerElements(
    elements: readonly Element[],
    pageInstanceId: PageInstanceId,
    signal: AbortSignal | undefined,
  ): {
    readonly candidateCount: number;
    readonly registeredCount: number;
    readonly aborted: boolean;
  } {
    if (signal?.aborted) {
      return { candidateCount: 0, registeredCount: 0, aborted: true };
    }

    const candidates = this.selector.select(elements);
    const grouped = this.grouper.group(candidates);
    let registeredCount = 0;
    let aborted = false;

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

    if (signal?.aborted) {
      aborted = true;
    }
    return { candidateCount: candidates.length, registeredCount, aborted };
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
