import { CueviaError } from "../core/errors";
import type {
  ElementRegistration,
  LiveElementRegistry,
  RegistryObserver,
  Unsubscribe,
} from "./registry";
import type {
  ElementRecord,
  PageInstanceId,
  ReferenceHint,
  RegistryLifecycleState,
  RuntimeElementId,
} from "./types";

/** Provisional bound on the enumerable index. D06 benchmarks concrete defaults. */
export const MAX_REGISTRY_ENTRIES = 5000;

export interface LiveRegistryOptions {
  readonly maxEntries?: number;
}

interface InternalEntry {
  readonly element: Element;
  record: ElementRecord;
}

interface Subscription {
  readonly observer: RegistryObserver;
}

interface RecordFields {
  readonly runtimeElementId: RuntimeElementId;
  readonly pageInstanceId: PageInstanceId;
  readonly presentationRevision: number;
  readonly candidateKind: ElementRegistration["candidateKind"];
  readonly parentCandidateId: RuntimeElementId | null;
  readonly referenceHint: ReferenceHint | null;
  readonly lifecycleState: RegistryLifecycleState;
}

function snapshotHint(hint: ReferenceHint | null): ReferenceHint | null {
  if (hint === null) {
    return null;
  }
  return Object.freeze({
    source: hint.source,
    value: hint.value,
    uncertainty: hint.uncertainty,
  });
}

function hintsEqual(left: ReferenceHint | null, right: ReferenceHint | null): boolean {
  if (left === right) {
    return true;
  }
  if (left === null || right === null) {
    return false;
  }
  return (
    left.source === right.source &&
    left.value === right.value &&
    left.uncertainty === right.uncertainty
  );
}

function createRecord(fields: RecordFields): ElementRecord {
  return Object.freeze({
    runtimeElementId: fields.runtimeElementId,
    pageInstanceId: fields.pageInstanceId,
    presentationRevision: fields.presentationRevision,
    candidateKind: fields.candidateKind,
    parentCandidateId: fields.parentCandidateId,
    referenceHint: fields.referenceHint,
    lifecycleState: fields.lifecycleState,
  });
}

function resolveMaxEntries(options?: LiveRegistryOptions): number {
  const value = options?.maxEntries ?? MAX_REGISTRY_ENTRIES;
  if (!Number.isInteger(value) || value <= 0) {
    throw new CueviaError("INVALID_CONFIG", "Registry maxEntries must be a positive integer.");
  }
  return value;
}

/**
 * Page-scoped live element registry.
 *
 * - Records omit live DOM nodes; node references stay internal.
 * - `runtimeElementId` is opaque and runtime-local, never a DOM id.
 * - `discover` registers or updates a record without duplicating it; context
 *   changes increment `presentationRevision` and notify `onUpdated`.
 * - `lookup` is read-only and returns the last frozen record snapshot.
 * - The enumerable index is bounded (`maxEntries`); the oldest entry is evicted
 *   with an `onRemoved` notification when full.
 * - `resetPage` clears only the affected page; `stop` clears records and
 *   subscriptions after notifying removals.
 */
export class LiveDomRegistry implements LiveElementRegistry {
  private readonly entries = new Map<RuntimeElementId, InternalEntry>();
  private readonly idsByElement = new WeakMap<Element, RuntimeElementId>();
  private readonly subscriptions = new Set<Subscription>();
  private readonly maxEntries: number;
  private nextId = 1;

  constructor(options?: LiveRegistryOptions) {
    this.maxEntries = resolveMaxEntries(options);
  }

  discover(node: Element, registration: ElementRegistration): ElementRecord {
    const referenceHint = snapshotHint(registration.referenceHint);
    const existingId = this.idsByElement.get(node);
    const existing = existingId === undefined ? undefined : this.entries.get(existingId);

    if (existingId !== undefined && existing === undefined) {
      this.idsByElement.delete(node);
    }

    if (existingId !== undefined && existing !== undefined) {
      if (existing.record.pageInstanceId !== registration.pageInstanceId) {
        const removed = this.deleteEntry(existingId, existing);
        this.notifyRemoved(removed);
      } else {
        const changed =
          existing.record.candidateKind !== registration.candidateKind ||
          existing.record.parentCandidateId !== registration.parentCandidateId ||
          !hintsEqual(existing.record.referenceHint, referenceHint);

        if (!changed) {
          return existing.record;
        }

        const updated = createRecord({
          runtimeElementId: existing.record.runtimeElementId,
          pageInstanceId: existing.record.pageInstanceId,
          presentationRevision: existing.record.presentationRevision + 1,
          candidateKind: registration.candidateKind,
          parentCandidateId: registration.parentCandidateId,
          referenceHint,
          lifecycleState: "updated",
        });
        existing.record = updated;
        this.notifyUpdated(updated);
        return updated;
      }
    }

    if (this.entries.size >= this.maxEntries) {
      this.evictOldest();
    }

    const runtimeElementId = this.createId();
    const record = createRecord({
      runtimeElementId,
      pageInstanceId: registration.pageInstanceId,
      presentationRevision: 1,
      candidateKind: registration.candidateKind,
      parentCandidateId: registration.parentCandidateId,
      referenceHint,
      lifecycleState: "registered",
    });
    this.entries.set(runtimeElementId, { element: node, record });
    this.idsByElement.set(node, runtimeElementId);
    this.notifyRegistered(record);
    return record;
  }

  lookup(target: Element): ElementRecord | null {
    const id = this.idsByElement.get(target);
    if (id === undefined) {
      return null;
    }
    const entry = this.entries.get(id);
    if (entry === undefined) {
      this.idsByElement.delete(target);
      return null;
    }
    return entry.record;
  }

  /**
   * Explicit removal for mutation reconciliation (D05). Not part of the D01
   * interface; kept on the implementation until the contract is extended.
   */
  remove(target: Element): ElementRecord | null {
    const id = this.idsByElement.get(target);
    if (id === undefined) {
      return null;
    }
    const entry = this.entries.get(id);
    if (entry === undefined) {
      this.idsByElement.delete(target);
      return null;
    }
    const removed = this.deleteEntry(id, entry);
    this.notifyRemoved(removed);
    return removed;
  }

  subscribe(observer: RegistryObserver): Unsubscribe {
    const subscription: Subscription = { observer };
    this.subscriptions.add(subscription);
    return () => {
      this.subscriptions.delete(subscription);
    };
  }

  resetPage(pageInstanceId: PageInstanceId): void {
    const removed: ElementRecord[] = [];
    for (const [id, entry] of Array.from(this.entries.entries())) {
      if (entry.record.pageInstanceId === pageInstanceId) {
        removed.push(this.deleteEntry(id, entry));
      }
    }
    for (const record of removed) {
      this.notifyRemoved(record);
    }
  }

  stop(): void {
    const subscriptions = Array.from(this.subscriptions);
    const removed: ElementRecord[] = [];
    for (const [id, entry] of Array.from(this.entries.entries())) {
      removed.push(this.deleteEntry(id, entry));
    }
    this.subscriptions.clear();
    for (const record of removed) {
      for (const subscription of subscriptions) {
        this.notifyObserver(subscription.observer, (observer) => observer.onRemoved?.(record));
      }
    }
  }

  private createId(): RuntimeElementId {
    const id = `el_${this.nextId}`;
    this.nextId += 1;
    return id;
  }

  private deleteEntry(id: RuntimeElementId, entry: InternalEntry): ElementRecord {
    this.entries.delete(id);
    this.idsByElement.delete(entry.element);
    return createRecord({
      runtimeElementId: entry.record.runtimeElementId,
      pageInstanceId: entry.record.pageInstanceId,
      presentationRevision: entry.record.presentationRevision,
      candidateKind: entry.record.candidateKind,
      parentCandidateId: entry.record.parentCandidateId,
      referenceHint: entry.record.referenceHint,
      lifecycleState: "removed",
    });
  }

  private evictOldest(): void {
    const oldest = this.entries.entries().next().value;
    if (oldest === undefined) {
      return;
    }
    const [id, entry] = oldest;
    const removed = this.deleteEntry(id, entry);
    this.notifyRemoved(removed);
  }

  private notifyObserver(
    observer: RegistryObserver,
    callback: (observer: RegistryObserver) => void,
  ): void {
    try {
      callback(observer);
    } catch {
      // Consumer failures must not corrupt registry state or block other observers.
    }
  }

  private notify(dispatch: (observer: RegistryObserver) => void): void {
    for (const subscription of Array.from(this.subscriptions)) {
      if (!this.subscriptions.has(subscription)) {
        continue;
      }
      this.notifyObserver(subscription.observer, dispatch);
    }
  }

  private notifyRegistered(record: ElementRecord): void {
    this.notify((observer) => observer.onRegistered?.(record));
  }

  private notifyUpdated(record: ElementRecord): void {
    this.notify((observer) => observer.onUpdated?.(record));
  }

  private notifyRemoved(record: ElementRecord): void {
    this.notify((observer) => observer.onRemoved?.(record));
  }
}
