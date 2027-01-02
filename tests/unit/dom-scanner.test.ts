import { afterEach, describe, expect, it } from "vitest";

import { CueviaError } from "../../src/core/errors";
import { BoundedDomScanner, SCAN_BATCH_SIZE } from "../../src/discovery/dom-scanner";
import type { ScanBatch, ScanLimits, ScanRequest } from "../../src/discovery/scanner";
import { CAPTURE_CONSENT_SCOPE, ConsentGate } from "../../src/policy/consent";
import { ConsentPrivacyPolicy } from "../../src/policy/privacy-policy";

afterEach(() => {
  document.body.replaceChildren();
});

const DEFAULT_LIMITS: ScanLimits = { maxElements: 1000, maxDepth: 100 };

function scanRequest(
  root: ParentNode,
  limits: ScanLimits = DEFAULT_LIMITS,
  signal?: AbortSignal,
): ScanRequest {
  if (signal === undefined) {
    return { root, pageInstanceId: "page-1", limits };
  }
  return { root, pageInstanceId: "page-1", limits, signal };
}

function createGrantedScanner(): { gate: ConsentGate; scanner: BoundedDomScanner } {
  const gate = new ConsentGate();
  gate.grant(CAPTURE_CONSENT_SCOPE);
  return { gate, scanner: new BoundedDomScanner(new ConsentPrivacyPolicy(gate)) };
}

function createContainer(): HTMLElement {
  const container = document.createElement("main");
  document.body.append(container);
  return container;
}

async function collect(iterable: AsyncIterable<ScanBatch>): Promise<ScanBatch[]> {
  const batches: ScanBatch[] = [];
  for await (const batch of iterable) {
    batches.push(batch);
  }
  return batches;
}

function allElements(batches: readonly ScanBatch[]): Element[] {
  return batches.flatMap((batch) => [...batch.elements]);
}

describe("BoundedDomScanner consent gating", () => {
  it.each(["denied", "withdrawn", "expired"] as const)(
    "yields no batches when consent is %s",
    async (status) => {
      const gate = new ConsentGate();
      gate.set(CAPTURE_CONSENT_SCOPE, status);
      const scanner = new BoundedDomScanner(new ConsentPrivacyPolicy(gate));
      const container = createContainer();
      container.append(document.createElement("button"));

      const batches = await collect(scanner.scan(scanRequest(container)));

      expect(batches).toEqual([]);
    },
  );

  it("yields no batches for unknown consent", async () => {
    const scanner = new BoundedDomScanner(new ConsentPrivacyPolicy(new ConsentGate()));
    const container = createContainer();
    container.append(document.createElement("button"));

    const batches = await collect(scanner.scan(scanRequest(container)));

    expect(batches).toEqual([]);
  });

  it("does not read the DOM before consent is granted", async () => {
    const scanner = new BoundedDomScanner(new ConsentPrivacyPolicy(new ConsentGate()));
    const unreadableRoot = new Proxy(
      {},
      {
        get() {
          throw new Error("DOM was read without consent");
        },
      },
    ) as unknown as ParentNode;

    const batches = await collect(scanner.scan(scanRequest(unreadableRoot)));

    expect(batches).toEqual([]);
  });
});

describe("BoundedDomScanner traversal", () => {
  it("enumerates root and descendants in document order", async () => {
    const { scanner } = createGrantedScanner();
    const container = createContainer();
    container.innerHTML = `
      <header><a href="/products/headphones">Headphones</a></header>
      <section><button type="button">Buy</button><img src="headphones.jpg" alt="" /></section>
    `;

    const batches = await collect(scanner.scan(scanRequest(container)));
    const elements = allElements(batches);

    expect(elements.map((element) => element.localName)).toEqual([
      "main",
      "header",
      "a",
      "section",
      "button",
      "img",
    ]);
    expect(elements[0]).toBe(container);
    expect(batches).toHaveLength(1);
    expect(batches[0]?.done).toBe(true);
    expect(batches[0]?.truncated).toBe(false);
  });

  it("prunes excluded tags, attributes and subtrees without descending", async () => {
    const { scanner } = createGrantedScanner();
    const doc = document.implementation.createHTMLDocument("scanner-exclusions");
    doc.body.innerHTML = `
      <main>
        <button type="button">Visible</button>
        <input type="text" value="secret" />
        <textarea>secret</textarea>
        <select><option>One</option></select>
        <script>window.secret = true;</script>
        <style>.secret { color: red; }</style>
        <div aria-hidden="true"><button type="button">Hidden</button></div>
        <div data-cuevia-exclude=""><button type="button">Opted out</button></div>
        <div hidden><a href="/secret">Secret</a></div>
        <div contenteditable="true"><span>User text</span></div>
        <a href="/products/headphones"><img src="headphones.jpg" alt="" /></a>
      </main>
    `;

    const batches = await collect(scanner.scan(scanRequest(doc)));
    const elements = allElements(batches);

    expect(elements.map((element) => element.localName)).toEqual([
      "html",
      "body",
      "main",
      "button",
      "a",
      "img",
    ]);

    const excluded = doc.body.querySelectorAll(
      "input, textarea, select, option, script, style, " +
        "[aria-hidden='true'], [aria-hidden='true'] *, " +
        "[data-cuevia-exclude], [data-cuevia-exclude] *, " +
        "[hidden], [hidden] *, " +
        "[contenteditable='true'], [contenteditable='true'] *",
    );
    for (const element of Array.from(excluded)) {
      expect(elements).not.toContain(element);
    }

    const finalBatch = batches[batches.length - 1];
    expect(finalBatch?.done).toBe(true);
    expect(finalBatch?.truncated).toBe(false);
  });

  it("returns an empty completed batch when the root itself is excluded", async () => {
    const { scanner } = createGrantedScanner();
    const container = createContainer();
    container.setAttribute("data-cuevia-exclude", "");
    container.append(document.createElement("button"));

    const batches = await collect(scanner.scan(scanRequest(container)));

    expect(batches).toEqual([{ elements: [], done: true, truncated: false }]);
  });

  it("supports DocumentFragment and open ShadowRoot roots", async () => {
    const { scanner } = createGrantedScanner();
    const fragment = document.createDocumentFragment();
    const fragmentButton = document.createElement("button");
    fragment.append(fragmentButton);

    const host = document.createElement("div");
    const shadow = host.attachShadow({ mode: "open" });
    const shadowButton = document.createElement("button");
    shadow.append(shadowButton);

    const fragmentBatches = await collect(scanner.scan(scanRequest(fragment)));
    const shadowBatches = await collect(scanner.scan(scanRequest(shadow)));

    expect(fragmentBatches).toHaveLength(1);
    expect(fragmentBatches[0]?.elements[0]).toBe(fragmentButton);
    expect(shadowBatches).toHaveLength(1);
    expect(shadowBatches[0]?.elements[0]).toBe(shadowButton);
  });

  it("falls back safely for unsupported roots", async () => {
    const { scanner } = createGrantedScanner();
    const unsupportedRoots: readonly unknown[] = [
      null,
      undefined,
      {},
      { nodeType: 1, children: null },
      { nodeType: 1, children: { length: 0 } },
      { nodeType: 99, children: { length: 0, item: () => null } },
    ];

    for (const root of unsupportedRoots) {
      const batches = await collect(scanner.scan(scanRequest(root as ParentNode)));
      expect(batches).toEqual([{ elements: [], done: true, truncated: false }]);
    }
  });
});

describe("BoundedDomScanner limits and batching", () => {
  it("stops at maxElements and reports truncation when work remains", async () => {
    const { scanner } = createGrantedScanner();
    const container = createContainer();
    for (let index = 0; index < 5; index += 1) {
      container.append(document.createElement("button"));
    }

    const batches = await collect(
      scanner.scan(scanRequest(container, { maxElements: 2, maxDepth: 10 })),
    );

    expect(batches).toHaveLength(1);
    expect(batches[0]?.elements.map((element) => element.localName)).toEqual(["main", "button"]);
    expect(batches[0]?.done).toBe(true);
    expect(batches[0]?.truncated).toBe(true);
  });

  it("does not report truncation when maxElements exactly exhausts the scope", async () => {
    const { scanner } = createGrantedScanner();
    const container = createContainer();
    for (let index = 0; index < 5; index += 1) {
      container.append(document.createElement("button"));
    }

    const batches = await collect(
      scanner.scan(scanRequest(container, { maxElements: 6, maxDepth: 10 })),
    );

    expect(batches).toHaveLength(1);
    expect(batches[0]?.elements).toHaveLength(6);
    expect(batches[0]?.done).toBe(true);
    expect(batches[0]?.truncated).toBe(false);
  });

  it("returns an empty done batch with maxElements 0 on an element root", async () => {
    const { scanner } = createGrantedScanner();
    const container = createContainer();

    const batches = await collect(
      scanner.scan(scanRequest(container, { maxElements: 0, maxDepth: 10 })),
    );

    expect(batches).toEqual([{ elements: [], done: true, truncated: true }]);
  });

  it("does not report truncation for an empty root scope with maxElements 0", async () => {
    const { scanner } = createGrantedScanner();
    const fragment = document.createDocumentFragment();

    const batches = await collect(
      scanner.scan(scanRequest(fragment, { maxElements: 0, maxDepth: 10 })),
    );

    expect(batches).toEqual([{ elements: [], done: true, truncated: false }]);
  });

  it("stops descending at maxDepth and reports truncation when children exist", async () => {
    const { scanner } = createGrantedScanner();
    const container = createContainer();
    container.innerHTML = "<section><button>Deep</button></section>";

    const depthOne = await collect(
      scanner.scan(scanRequest(container, { maxElements: 100, maxDepth: 1 })),
    );
    const depthTwo = await collect(
      scanner.scan(scanRequest(container, { maxElements: 100, maxDepth: 2 })),
    );

    expect(allElements(depthOne).map((element) => element.localName)).toEqual(["main", "section"]);
    expect(depthOne[0]?.truncated).toBe(true);

    expect(allElements(depthTwo).map((element) => element.localName)).toEqual([
      "main",
      "section",
      "button",
    ]);
    expect(depthTwo[0]?.truncated).toBe(false);
  });

  it("yields bounded batches and marks only the final batch as done", async () => {
    const { scanner } = createGrantedScanner();
    const container = createContainer();
    for (let index = 0; index < SCAN_BATCH_SIZE + 5; index += 1) {
      container.append(document.createElement("button"));
    }

    const batches = await collect(scanner.scan(scanRequest(container)));
    const elements = allElements(batches);

    expect(batches).toHaveLength(2);
    expect(batches[0]?.elements).toHaveLength(SCAN_BATCH_SIZE);
    expect(batches[0]?.done).toBe(false);
    expect(batches[1]?.elements).toHaveLength(6);
    expect(batches[1]?.done).toBe(true);
    expect(batches[1]?.truncated).toBe(false);
    expect(elements).toHaveLength(SCAN_BATCH_SIZE + 6);
    expect(new Set(elements).size).toBe(elements.length);
  });

  it("rejects invalid scan limits synchronously", () => {
    const { scanner } = createGrantedScanner();
    const invalidLimits: readonly unknown[] = [
      null,
      {},
      { maxElements: -1, maxDepth: 1 },
      { maxElements: 1, maxDepth: -1 },
      { maxElements: 1.5, maxDepth: 1 },
      { maxElements: Number.NaN, maxDepth: 1 },
      { maxElements: Number.POSITIVE_INFINITY, maxDepth: 1 },
      { maxElements: 1, maxDepth: 1.5 },
    ];

    for (const limits of invalidLimits) {
      let thrown: unknown;
      try {
        scanner.scan({
          root: document.body,
          pageInstanceId: "page-1",
          limits: limits as ScanLimits,
        });
      } catch (error) {
        thrown = error;
      }

      expect(thrown).toBeInstanceOf(CueviaError);
      expect((thrown as CueviaError).code).toBe("INVALID_CONFIG");
    }
  });
});

describe("BoundedDomScanner cancellation", () => {
  it("yields nothing when the signal is already aborted", async () => {
    const { scanner } = createGrantedScanner();
    const controller = new AbortController();
    controller.abort();
    const container = createContainer();
    container.append(document.createElement("button"));

    const batches = await collect(
      scanner.scan(scanRequest(container, { maxElements: 100, maxDepth: 10 }, controller.signal)),
    );

    expect(batches).toEqual([]);
  });

  it("stops immediately when aborted between batches", async () => {
    const { scanner } = createGrantedScanner();
    const controller = new AbortController();
    const container = createContainer();
    for (let index = 0; index < SCAN_BATCH_SIZE + 20; index += 1) {
      container.append(document.createElement("button"));
    }

    const iterator = scanner
      .scan(scanRequest(container, { maxElements: 1000, maxDepth: 10 }, controller.signal))
      [Symbol.asyncIterator]();
    const first = await iterator.next();
    expect(first.done).toBe(false);
    if (first.done) {
      return;
    }
    expect(first.value.done).toBe(false);
    expect(first.value.elements).toHaveLength(SCAN_BATCH_SIZE);

    controller.abort();
    const second = await iterator.next();

    expect(second.done).toBe(true);
  });

  it("stops at the next element when consent is withdrawn mid-scan", async () => {
    const { gate, scanner } = createGrantedScanner();
    const container = createContainer();
    for (let index = 0; index < SCAN_BATCH_SIZE + 20; index += 1) {
      container.append(document.createElement("button"));
    }

    const iterator = scanner.scan(scanRequest(container))[Symbol.asyncIterator]();
    const first = await iterator.next();
    expect(first.done).toBe(false);
    if (first.done) {
      return;
    }
    expect(first.value.done).toBe(false);

    gate.withdraw(CAPTURE_CONSENT_SCOPE);
    const second = await iterator.next();

    expect(second.done).toBe(true);
  });
});
