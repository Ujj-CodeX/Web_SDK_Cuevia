/**
 * Exclusion-first DOM rules shared by discovery, extraction, registration and
 * observer handoff.
 *
 * Checks are cheap and side-effect free: they read tag names and a small set of
 * standard attributes only. They never read layout, form values, text content
 * or URLs.
 */

/**
 * Optional host opt-out marker. Any element carrying this attribute, or any of
 * its descendants, is excluded from discovery. Hosts never need to add it.
 */
export const EXCLUDED_SUBTREE_ATTRIBUTE = "data-cuevia-exclude";

const EXCLUDED_TAGS: ReadonlySet<string> = new Set([
  "base",
  "datalist",
  "head",
  "input",
  "link",
  "meta",
  "noscript",
  "optgroup",
  "option",
  "output",
  "script",
  "select",
  "style",
  "template",
  "textarea",
  "title",
]);

const ELEMENT_NODE = 1;
const DOCUMENT_FRAGMENT_NODE = 11;
const ARIA_HIDDEN = "aria-hidden";
const CONTENT_EDITABLE = "contenteditable";

/**
 * Returns the parent element, crossing an open shadow root boundary to its
 * host. Shared by policy ancestor checks and candidate grouping.
 */
export function parentElementOf(element: Element): Element | null {
  const parentNode = element.parentNode;
  if (!parentNode) {
    return null;
  }
  if (parentNode.nodeType === ELEMENT_NODE) {
    return parentNode as Element;
  }
  if (parentNode.nodeType === DOCUMENT_FRAGMENT_NODE) {
    // Walk across an open shadow root boundary to its host element.
    const host = (parentNode as { readonly host?: Element | null }).host;
    return host ?? null;
  }
  return null;
}

/**
 * True when `element` itself starts an excluded subtree. Does not walk
 * ancestors, so traversal can skip the whole subtree at once.
 */
export function isExcludedSubtreeRoot(element: Element): boolean {
  if (EXCLUDED_TAGS.has(element.localName.toLowerCase())) {
    return true;
  }
  if (element.hasAttribute(EXCLUDED_SUBTREE_ATTRIBUTE)) {
    return true;
  }
  if (element.hasAttribute("hidden") || element.hasAttribute("inert")) {
    return true;
  }

  const ariaHidden = element.getAttribute(ARIA_HIDDEN);
  if (ariaHidden !== null && ariaHidden.trim().toLowerCase() === "true") {
    return true;
  }

  const contentEditable = element.getAttribute(CONTENT_EDITABLE);
  if (contentEditable !== null && contentEditable.trim().toLowerCase() !== "false") {
    return true;
  }

  return false;
}

/**
 * True when `element` or any ancestor (including open shadow hosts) starts an
 * excluded subtree. Used by policy evaluation where traversal context is not
 * available.
 */
export function isElementExcluded(element: Element): boolean {
  let current: Element | null = element;
  while (current !== null) {
    if (isExcludedSubtreeRoot(current)) {
      return true;
    }
    current = parentElementOf(current);
  }
  return false;
}
