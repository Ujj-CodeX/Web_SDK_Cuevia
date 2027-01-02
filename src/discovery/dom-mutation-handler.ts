import { CueviaError } from "../core/errors";
import { isElementExcluded } from "../policy/exclusions";
import type { PrivacyPolicy } from "../policy/privacy-policy";
import type { CandidateSelector } from "./candidate-selector";
import type { DiscoveryPipeline, DiscoveryRequest } from "./discovery-pipeline";
import type { LiveDomRegistry } from "./live-registry";
import type { DiscoveryMutationHandler } from "./mutation-handler";
import type { ScanLimits } from "./scanner";
import type { PageInstanceId } from "./types";

/** Provisional bound on coalesced mutation roots. D06 benchmarks real pages. */
export const MAX_PENDING_MUTATION_ROOTS = 200;

const ELEMENT_NODE = 1;
const DOCUMENT_FRAGMENT_NODE = 11;

const OBSERVED_ATTRIBUTES: ReadonlySet<string> = new Set([
  "aria-hidden",
  "contenteditable",
  "data-cuevia-exclude",
  "data-testid",
  "hidden",
  "href",
  "id",
  "inert",
  "role",
]);

export interface MutationHandlerOptions {
  readonly pipeline: DiscoveryPipeline;
  readonly registry: LiveDomRegistry;
  readonly policy: PrivacyPolicy;
  readonly selector: CandidateSelector;
  readonly pageInstanceId: PageInstanceId;
  readonly limits?: ScanLimits;
  readonly maxPendingRoots?: number;
  readonly onOverflow?: (droppedRoots: number) => void;
}

interface PendingSnapshot {
  readonly added: readonly Element[];
  readonly removed: readonly Element[];
  readonly changed: readonly Element[];
}

function isElementNode(node: Node): node is Element {
  return node.nodeType === ELEMENT_NODE;
}

function collectSubtreeElements(root: Element): Element[] {
  return [root, ...Array.from(root.getElementsByTagName("*"))];
}

function coalesceRoots(roots: readonly Element[]): Element[] {
  const unique: Element[] = [];
  const seen = new Set<Element>();
  for (const root of roots) {
    if (!seen.has(root)) {
      seen.add(root);
      unique.push(root);
    }
  }
  return unique.filter((root) => !unique.some((other) => other !== root && other.contains(root)));
}

function isSnapshotEmpty(snapshot: PendingSnapshot): boolean {
  return (
    snapshot.added.length === 0 && snapshot.removed.length === 0 && snapshot.changed.length === 0
  );
}

function resolveMaxPendingRoots(value: number | undefined): number {
  const resolved = value ?? MAX_PENDING_MUTATION_ROOTS;
  if (!Number.isInteger(resolved) || resolved <= 0) {
    throw new CueviaError(
      "INVALID_CONFIG",
      "Mutation handler maxPendingRoots must be a positive integer.",
    );
  }
  return resolved;
}

/**
 * Coalesced, bounded mutation reconciliation for DOM Discovery.
 *
 * - Attaches one MutationObserver per start() session; repeated start() is
 *   idempotent.
 * - Coalesces added/removed/attribute changes into pending sets, bounds the
 *   queue and reports overflow instead of silently dropping coverage.
 * - Reconciles only affected subtrees through DiscoveryPipeline.
 * - Removes stale registry records for detached or newly excluded elements.
 * - stop() disconnects the observer, cancels queued work and aborts in-flight
 *   scans.
 */
export class DomMutationHandler implements DiscoveryMutationHandler {
  private readonly pipeline: DiscoveryPipeline;
  private readonly registry: LiveDomRegistry;
  private readonly policy: PrivacyPolicy;
  private readonly selector: CandidateSelector;
  private readonly pageInstanceId: PageInstanceId;
  private readonly limits: ScanLimits | undefined;
  private readonly maxPendingRoots: number;
  private readonly onOverflow: ((droppedRoots: number) => void) | undefined;

  private observer: MutationObserver | null = null;
  private abortController: AbortController | null = null;
  private sessionToken = 0;

  private readonly pendingAdded = new Set<Element>();
  private readonly pendingRemoved = new Set<Element>();
  private readonly pendingChanged = new Set<Element>();

  private droppedRoots = 0;
  private flushScheduled = false;
  private flushRequested = false;
  private flushing = false;

  constructor(options: MutationHandlerOptions) {
    this.pipeline = options.pipeline;
    this.registry = options.registry;
    this.policy = options.policy;
    this.selector = options.selector;
    this.pageInstanceId = options.pageInstanceId;
    this.limits = options.limits;
    this.maxPendingRoots = resolveMaxPendingRoots(options.maxPendingRoots);
    this.onOverflow = options.onOverflow;
  }

  start(scope: Document): void {
    if (this.observer !== null) {
      return;
    }
    if (typeof MutationObserver === "undefined") {
      return;
    }

    this.sessionToken += 1;
    const token = this.sessionToken;
    this.abortController = new AbortController();
    this.droppedRoots = 0;

    this.observer = new MutationObserver((records) => {
      this.handleRecords(records, token);
    });
    this.observer.observe(scope, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: Array.from(OBSERVED_ATTRIBUTES),
    });
  }

  stop(): void {
    if (this.observer !== null) {
      this.observer.disconnect();
      this.observer = null;
    }
    this.sessionToken += 1;
    if (this.abortController !== null) {
      this.abortController.abort();
      this.abortController = null;
    }

    this.pendingAdded.clear();
    this.pendingRemoved.clear();
    this.pendingChanged.clear();
    this.droppedRoots = 0;
    this.flushScheduled = false;
    this.flushRequested = false;
  }

  private handleRecords(records: MutationRecord[], token: number): void {
    if (token !== this.sessionToken) {
      return;
    }

    for (const record of records) {
      if (record.type === "childList") {
        this.enqueueNodes(record.addedNodes, this.pendingAdded);
        this.enqueueNodes(record.removedNodes, this.pendingRemoved);
      } else if (record.type === "attributes" && isElementNode(record.target)) {
        const attributeName = record.attributeName?.toLowerCase();
        if (attributeName !== undefined && OBSERVED_ATTRIBUTES.has(attributeName)) {
          this.addPending(this.pendingChanged, record.target);
        }
      }
    }

    if (
      this.pendingAdded.size > 0 ||
      this.pendingRemoved.size > 0 ||
      this.pendingChanged.size > 0 ||
      this.droppedRoots > 0
    ) {
      this.scheduleFlush();
    }
  }

  private enqueueNodes(nodes: ArrayLike<Node>, targetSet: Set<Element>): void {
    for (const node of Array.from(nodes)) {
      if (isElementNode(node)) {
        this.addPending(targetSet, node);
      } else if (node.nodeType === DOCUMENT_FRAGMENT_NODE) {
        for (const child of Array.from(node.childNodes)) {
          if (isElementNode(child)) {
            this.addPending(targetSet, child);
          }
        }
      }
    }
  }

  private addPending(targetSet: Set<Element>, element: Element): void {
    if (targetSet.has(element)) {
      return;
    }
    const pendingTotal =
      this.pendingAdded.size + this.pendingRemoved.size + this.pendingChanged.size;
    if (pendingTotal >= this.maxPendingRoots) {
      this.droppedRoots += 1;
      return;
    }
    targetSet.add(element);
  }

  private scheduleFlush(): void {
    if (this.flushing) {
      this.flushRequested = true;
      return;
    }
    if (this.flushScheduled) {
      return;
    }
    this.flushScheduled = true;
    const token = this.sessionToken;
    queueMicrotask(() => {
      this.flushScheduled = false;
      if (token !== this.sessionToken) {
        return;
      }
      void this.runFlush(token);
    });
  }

  private takePending(): PendingSnapshot {
    const snapshot: PendingSnapshot = {
      added: Array.from(this.pendingAdded),
      removed: Array.from(this.pendingRemoved),
      changed: Array.from(this.pendingChanged),
    };
    this.pendingAdded.clear();
    this.pendingRemoved.clear();
    this.pendingChanged.clear();

    if (this.droppedRoots > 0) {
      const dropped = this.droppedRoots;
      this.droppedRoots = 0;
      this.notifyOverflow(dropped);
    }
    return snapshot;
  }

  private notifyOverflow(droppedRoots: number): void {
    if (this.onOverflow === undefined) {
      return;
    }
    try {
      this.onOverflow(droppedRoots);
    } catch {
      // Consumer errors must not break reconciliation.
    }
  }

  private async runFlush(token: number): Promise<void> {
    if (this.flushing) {
      this.flushRequested = true;
      return;
    }
    this.flushing = true;
    try {
      do {
        this.flushRequested = false;
        if (token !== this.sessionToken) {
          return;
        }
        const snapshot = this.takePending();
        if (!isSnapshotEmpty(snapshot)) {
          await this.reconcile(snapshot, token);
        }
      } while (this.flushRequested && token === this.sessionToken);
    } finally {
      this.flushing = false;
      if (this.flushRequested && this.observer !== null) {
        this.scheduleFlush();
      }
    }
  }

  private async reconcile(snapshot: PendingSnapshot, token: number): Promise<void> {
    const signal = this.abortController?.signal;
    if (signal === undefined || signal.aborted || token !== this.sessionToken) {
      return;
    }

    const movedRoots: Element[] = [];
    for (const root of snapshot.removed) {
      if (root.isConnected) {
        movedRoots.push(root);
        continue;
      }
      this.removeSubtreeRecords(root, token);
    }

    const scanCandidates: Element[] = [];
    for (const root of [...snapshot.added, ...movedRoots, ...snapshot.changed]) {
      if (root.isConnected) {
        scanCandidates.push(root);
      }
    }

    const roots = coalesceRoots(scanCandidates);
    for (const root of roots) {
      if (token !== this.sessionToken || signal.aborted) {
        return;
      }
      const request: DiscoveryRequest =
        this.limits === undefined
          ? { root, pageInstanceId: this.pageInstanceId, signal }
          : { root, pageInstanceId: this.pageInstanceId, limits: this.limits, signal };
      await this.pipeline.discoverScope(request);
    }

    if (token !== this.sessionToken || signal.aborted) {
      return;
    }

    for (const root of roots) {
      this.cleanupExcludedSubtree(root, token);
      if (token !== this.sessionToken) {
        return;
      }
    }

    for (const target of snapshot.changed) {
      if (!target.isConnected) {
        continue;
      }
      this.cleanupExcludedSubtree(target, token);
      if (token !== this.sessionToken) {
        return;
      }
      this.cleanupNonCandidateTarget(target);
    }
  }

  private removeSubtreeRecords(root: Element, token: number): void {
    for (const element of collectSubtreeElements(root)) {
      if (token !== this.sessionToken) {
        return;
      }
      if (element.isConnected) {
        continue;
      }
      this.registry.remove(element);
    }
  }

  private cleanupExcludedSubtree(root: Element, token: number): void {
    for (const element of collectSubtreeElements(root)) {
      if (token !== this.sessionToken) {
        return;
      }
      if (!element.isConnected) {
        continue;
      }
      if (!isElementExcluded(element)) {
        continue;
      }
      this.registry.remove(element);
    }
  }

  private cleanupNonCandidateTarget(target: Element): void {
    if (!this.policy.isCaptureAllowed().allowed) {
      return;
    }
    if (this.registry.lookup(target) === null) {
      return;
    }
    if (isElementExcluded(target)) {
      this.registry.remove(target);
      return;
    }
    if (this.selector.select([target]).length === 0) {
      this.registry.remove(target);
    }
  }
}
