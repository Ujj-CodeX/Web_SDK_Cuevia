import { CueviaError } from "../core/errors";
import type { PrivacyPolicy } from "../policy/privacy-policy";
import type { DomScanner, ScanBatch, ScanLimits, ScanRequest } from "./scanner";

/**
 * Provisional batch size. D06 benchmarks concrete defaults; keeping it here
 * lets tuning change without touching traversal logic.
 */
export const SCAN_BATCH_SIZE = 100;

const ELEMENT_NODE = 1;
const DOCUMENT_NODE = 9;
const DOCUMENT_FRAGMENT_NODE = 11;

type SupportedRoot = Element | Document | DocumentFragment;

interface ElementSource {
  readonly length: number;
  item(index: number): Element | null;
}

interface TraversalFrame {
  readonly source: ElementSource;
  readonly depth: number;
  nextIndex: number;
}

interface PendingElement {
  readonly element: Element;
  readonly depth: number;
}

function isElementNode(root: SupportedRoot): root is Element {
  return root.nodeType === ELEMENT_NODE;
}

function isSupportedRoot(root: unknown): root is SupportedRoot {
  if (typeof root !== "object" || root === null) {
    return false;
  }
  const candidate = root as { readonly nodeType?: unknown; readonly children?: unknown };
  if (
    candidate.nodeType !== ELEMENT_NODE &&
    candidate.nodeType !== DOCUMENT_NODE &&
    candidate.nodeType !== DOCUMENT_FRAGMENT_NODE
  ) {
    return false;
  }
  const children = candidate.children;
  if (typeof children !== "object" || children === null) {
    return false;
  }
  const source = children as { readonly length?: unknown; readonly item?: unknown };
  return typeof source.length === "number" && typeof source.item === "function";
}

function singletonSource(element: Element): ElementSource {
  return {
    length: 1,
    item(index: number): Element | null {
      return index === 0 ? element : null;
    },
  };
}

function takeNextElement(stack: TraversalFrame[]): PendingElement | null {
  while (stack.length > 0) {
    const frame = stack[stack.length - 1];
    if (frame === undefined) {
      return null;
    }
    if (frame.nextIndex >= frame.source.length) {
      stack.pop();
      continue;
    }
    const element = frame.source.item(frame.nextIndex);
    frame.nextIndex += 1;
    if (element !== null) {
      return { element, depth: frame.depth };
    }
  }
  return null;
}

function hasPendingWork(stack: readonly TraversalFrame[]): boolean {
  return stack.some((frame) => frame.nextIndex < frame.source.length);
}

function isValidLimit(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function assertValidLimits(limits: unknown): asserts limits is ScanLimits {
  if (typeof limits !== "object" || limits === null) {
    throw new CueviaError("INVALID_CONFIG", "Scan limits must be a plain object.");
  }
  const candidate = limits as { readonly maxElements?: unknown; readonly maxDepth?: unknown };
  if (!isValidLimit(candidate.maxElements) || !isValidLimit(candidate.maxDepth)) {
    throw new CueviaError("INVALID_CONFIG", "Scan limits must be non-negative integers.");
  }
}

/**
 * Bounded, policy-linked DOM scanner.
 *
 * - Consent is checked before the root or any descendant is read.
 * - Excluded subtrees are pruned via the shared PrivacyPolicy; the scanner
 *   never descends into them.
 * - Traversal is depth-first in document order and keeps only an O(depth)
 *   stack of child cursors, so a wide parent does not allocate a full frontier.
 * - Elements are yielded in bounded batches. `truncated` is true only when a
 *   limit (maxElements or maxDepth) stopped traversal before the root was
 *   exhausted.
 * - Abort or consent withdrawal ends iteration immediately; no further batch
 *   is yielded and an unyielded partial batch is discarded.
 */
export class BoundedDomScanner implements DomScanner {
  private readonly policy: PrivacyPolicy;

  constructor(policy: PrivacyPolicy) {
    this.policy = policy;
  }

  scan(request: ScanRequest): AsyncIterable<ScanBatch> {
    assertValidLimits(request.limits);
    return this.run(request);
  }

  private async *run(request: ScanRequest): AsyncGenerator<ScanBatch> {
    // Yield once before any DOM access so iteration is genuinely asynchronous
    // and caller microtasks can run before traversal begins.
    await Promise.resolve();

    const { root, limits, signal } = request;

    if (signal?.aborted) {
      return;
    }
    if (!this.policy.isCaptureAllowed().allowed) {
      return;
    }
    if (!isSupportedRoot(root)) {
      yield { elements: [], done: true, truncated: false };
      return;
    }

    const stack: TraversalFrame[] = [];
    if (isElementNode(root)) {
      stack.push({ source: singletonSource(root), depth: 0, nextIndex: 0 });
    } else if (root.children.length > 0) {
      stack.push({ source: root.children, depth: 0, nextIndex: 0 });
    }

    const batch: Element[] = [];
    let total = 0;
    let truncatedByDepth = false;

    while (true) {
      if (signal?.aborted) {
        return;
      }

      if (total >= limits.maxElements) {
        yield {
          elements: batch,
          done: true,
          truncated: truncatedByDepth || hasPendingWork(stack),
        };
        return;
      }

      const next = takeNextElement(stack);
      if (next === null) {
        yield { elements: batch, done: true, truncated: truncatedByDepth };
        return;
      }

      const decision = this.policy.evaluate({ phase: "discovery", node: next.element });
      if (!decision.allowed) {
        if (decision.reason === "consent_not_granted") {
          return;
        }
        continue;
      }

      batch.push(next.element);
      total += 1;

      const hasChildren = next.element.children.length > 0;
      if (next.depth >= limits.maxDepth) {
        if (hasChildren) {
          truncatedByDepth = true;
        }
      } else if (hasChildren) {
        stack.push({
          source: next.element.children,
          depth: next.depth + 1,
          nextIndex: 0,
        });
      }

      if (total >= limits.maxElements) {
        yield {
          elements: batch,
          done: true,
          truncated: truncatedByDepth || hasPendingWork(stack),
        };
        return;
      }

      if (batch.length >= SCAN_BATCH_SIZE) {
        yield { elements: batch.splice(0, batch.length), done: false, truncated: false };
      }
    }
  }
}
