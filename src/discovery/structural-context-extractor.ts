import type { PrivacyPolicy } from "../policy/privacy-policy";
import type {
  ExtractionRequest,
  StructuralContext,
  StructuralContextExtractor,
} from "./context-extractor";
import type { ReferenceHint } from "./types";

const SAFE_IDENTIFIER_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const UUID_PATTERN = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const LONG_DIGIT_RUN_PATTERN = /\d{7,}/;
const DATA_HINT_ATTRIBUTES = ["data-testid"] as const;

const UNKNOWN_HINT: ReferenceHint = Object.freeze({
  source: "unknown",
  value: null,
  uncertainty: "unknown",
});

function looksLikePersonalIdentifier(value: string): boolean {
  if (value.includes("@")) {
    return true;
  }
  if (UUID_PATTERN.test(value)) {
    return true;
  }
  return LONG_DIGIT_RUN_PATTERN.test(value);
}

function sanitizeIdentifier(raw: string | null): string | null {
  if (raw === null) {
    return null;
  }
  const value = raw.trim();
  if (!SAFE_IDENTIFIER_PATTERN.test(value)) {
    return null;
  }
  if (looksLikePersonalIdentifier(value)) {
    return null;
  }
  return value;
}

function isUniqueId(element: Element, id: string): boolean {
  const root = element.getRootNode();
  const queryRoot = root as ParentNode;
  if (typeof queryRoot.querySelectorAll !== "function") {
    return false;
  }
  let matches: NodeListOf<Element>;
  try {
    matches = queryRoot.querySelectorAll(`[id="${id}"]`);
  } catch {
    return false;
  }
  return matches.length === 1 && matches[0] === element;
}

function sanitizeHref(raw: string | null, element: Element): string | null {
  if (raw === null) {
    return null;
  }
  const document = element.ownerDocument;
  if (document === null) {
    return null;
  }

  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.startsWith("#")) {
    return null;
  }
  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith("javascript:") ||
    lower.startsWith("data:") ||
    lower.startsWith("vbscript:")
  ) {
    return null;
  }

  let resolved: URL;
  try {
    resolved = new URL(trimmed, document.baseURI);
  } catch {
    return null;
  }
  if (resolved.protocol !== "http:" && resolved.protocol !== "https:") {
    return null;
  }
  if (document.location !== null && resolved.origin !== document.location.origin) {
    return null;
  }

  const pathname = resolved.pathname;
  if (pathname.length === 0 || pathname === "/" || pathname.length > 256) {
    return null;
  }

  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (looksLikePersonalIdentifier(pathname) || looksLikePersonalIdentifier(decoded)) {
    return null;
  }
  return pathname;
}

function evaluateScope(element: Element, policy: PrivacyPolicy, scope: string): boolean {
  return policy.evaluate({ phase: "extraction", node: element, scope }).allowed;
}

function createHint(
  source: ReferenceHint["source"],
  value: string,
  uncertainty: ReferenceHint["uncertainty"],
): ReferenceHint {
  return Object.freeze({ source, value, uncertainty });
}

function extractReferenceHint(element: Element, policy: PrivacyPolicy): ReferenceHint | null {
  let sawUnsafeHint = false;

  if (evaluateScope(element, policy, "id") && element.hasAttribute("id")) {
    const id = sanitizeIdentifier(element.getAttribute("id"));
    if (id !== null && isUniqueId(element, id)) {
      return createHint("id", id, "validated");
    }
    sawUnsafeHint = true;
  }

  if (
    element.localName.toLowerCase() === "a" &&
    evaluateScope(element, policy, "href") &&
    element.hasAttribute("href")
  ) {
    const href = sanitizeHref(element.getAttribute("href"), element);
    if (href !== null) {
      return createHint("href", href, "validated");
    }
    sawUnsafeHint = true;
  }

  for (const attribute of DATA_HINT_ATTRIBUTES) {
    if (evaluateScope(element, policy, attribute) && element.hasAttribute(attribute)) {
      const value = sanitizeIdentifier(element.getAttribute(attribute));
      if (value !== null) {
        return createHint("data_attribute", value, "uncertain");
      }
      sawUnsafeHint = true;
    }
  }

  return sawUnsafeHint ? UNKNOWN_HINT : null;
}

/**
 * Safe structural context extractor.
 *
 * - Consults the shared PrivacyPolicy before reading the element and before
 *   every attribute scope.
 * - Returns minimal, allowlisted structural context only: candidate kind, tag
 *   name and an optional sanitized reference hint.
 * - Never reads form values, arbitrary text, class names or HTML.
 * - Unsafe or ambiguous reference values become an explicit unknown hint;
 *   missing reference attributes leave `referenceHint` null.
 */
export class SafeStructuralContextExtractor implements StructuralContextExtractor {
  extract(request: ExtractionRequest): StructuralContext | null {
    const { candidate, policy } = request;
    const decision = policy.evaluate({ phase: "extraction", node: candidate.element });
    if (!decision.allowed) {
      return null;
    }

    const referenceHint = extractReferenceHint(candidate.element, policy);
    return Object.freeze({
      candidateKind: candidate.kind,
      tagName: candidate.element.localName.toLowerCase(),
      referenceHint,
    });
  }
}
