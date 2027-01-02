import type { PrivacyPolicy } from "../policy/privacy-policy";
import type { CandidateSelector } from "./candidate-selector";
import type { Candidate, CandidateKind } from "./types";

const ROLE_ATTRIBUTE = "role";
const HREF_ATTRIBUTE = "href";

const DISCLOSURE_TAGS: ReadonlySet<string> = new Set(["details", "summary"]);
const MEDIA_TAGS: ReadonlySet<string> = new Set(["audio", "img", "picture", "video"]);
const REGION_TAGS: ReadonlySet<string> = new Set(["article", "main", "section"]);

const PERMITTED_ROLES: ReadonlySet<string> = new Set([
  "button",
  "checkbox",
  "combobox",
  "link",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "option",
  "radio",
  "searchbox",
  "slider",
  "spinbutton",
  "switch",
  "tab",
  "textbox",
]);

interface Classification {
  readonly kind: CandidateKind;
  readonly evidence: readonly string[];
}

function isNavigableHref(element: Element): boolean {
  if (!element.hasAttribute(HREF_ATTRIBUTE)) {
    return false;
  }
  const href = (element.getAttribute(HREF_ATTRIBUTE) ?? "").trim();
  if (href.length === 0 || href.startsWith("#")) {
    return false;
  }
  const lower = href.toLowerCase();
  if (
    lower.startsWith("javascript:") ||
    lower.startsWith("data:") ||
    lower.startsWith("vbscript:")
  ) {
    return false;
  }
  return true;
}

function classify(element: Element): Classification | null {
  const tagName = element.localName.toLowerCase();

  if (tagName === "a") {
    return isNavigableHref(element)
      ? { kind: "interactive", evidence: ["native-link", "navigable-href"] }
      : null;
  }
  if (tagName === "button") {
    return { kind: "interactive", evidence: ["native-button"] };
  }
  if (DISCLOSURE_TAGS.has(tagName)) {
    return { kind: "interactive", evidence: ["native-disclosure"] };
  }
  if (MEDIA_TAGS.has(tagName)) {
    return { kind: "media", evidence: ["native-media"] };
  }
  if (REGION_TAGS.has(tagName)) {
    return { kind: "content_region", evidence: ["semantic-region"] };
  }

  const role = element.getAttribute(ROLE_ATTRIBUTE);
  if (role !== null) {
    const normalized = role.trim().toLowerCase();
    if (PERMITTED_ROLES.has(normalized)) {
      return { kind: "custom_control", evidence: ["permitted-role"] };
    }
  }

  return null;
}

/**
 * Structural candidate selector.
 *
 * - Deterministic and framework-independent: rules use only tag names,
 *   permitted roles and link navigability.
 * - Policy-linked: the shared PrivacyPolicy must allow each node in the
 *   `discovery` phase before it can be classified.
 * - No business semantics: never reads text content, class names, form values
 *   or assigns categories such as "product" or "checkout".
 * - Deduplicates by element identity and preserves input order.
 */
export class StructuralCandidateSelector implements CandidateSelector {
  private readonly policy: PrivacyPolicy;

  constructor(policy: PrivacyPolicy) {
    this.policy = policy;
  }

  select(elements: readonly Element[]): readonly Candidate[] {
    const seen = new Set<Element>();
    const candidates: Candidate[] = [];

    for (const element of elements) {
      if (seen.has(element)) {
        continue;
      }
      seen.add(element);

      const decision = this.policy.evaluate({ phase: "discovery", node: element });
      if (!decision.allowed) {
        continue;
      }

      const classification = classify(element);
      if (classification === null) {
        continue;
      }

      candidates.push(
        Object.freeze({
          element,
          kind: classification.kind,
          evidence: Object.freeze([...classification.evidence]),
        }),
      );
    }

    return Object.freeze(candidates);
  }
}
