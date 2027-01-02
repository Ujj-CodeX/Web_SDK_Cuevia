import type { PageInstanceId } from "./types";

/** Work bounds supplied to a scan. D06 benchmarks concrete defaults. */
export interface ScanLimits {
  readonly maxElements: number;
  readonly maxDepth: number;
}

export interface ScanRequest {
  readonly root: ParentNode;
  readonly pageInstanceId: PageInstanceId;
  readonly limits: ScanLimits;
  /** Cooperative cancellation for stop, teardown and page transitions. */
  readonly signal?: AbortSignal;
}

export interface ScanBatch {
  readonly elements: readonly Element[];
  readonly done: boolean;
  /** True when a limit stopped traversal before the root was exhausted. */
  readonly truncated: boolean;
}

/**
 * DOM Scanner boundary: discover eligible scopes and enumerate candidate nodes
 * in bounded batches. Implementations must not serialize the DOM or read layout.
 * D01 defines only this boundary; no traversal is implemented.
 */
export interface DomScanner {
  scan(request: ScanRequest): AsyncIterable<ScanBatch>;
}
