import { afterEach, describe, expect, it } from "vitest";

import {
  EXCLUDED_SUBTREE_ATTRIBUTE,
  isElementExcluded,
  isExcludedSubtreeRoot,
} from "../../src/policy/exclusions";

afterEach(() => {
  document.body.replaceChildren();
});

const EXCLUDED_TAG_NAMES = [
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
] as const;

const ALLOWED_TAG_NAMES = [
  "a",
  "article",
  "button",
  "div",
  "form",
  "img",
  "label",
  "main",
  "p",
  "section",
  "span",
] as const;

describe("isExcludedSubtreeRoot", () => {
  it.each(EXCLUDED_TAG_NAMES)("excludes <%s> and its subtree", (tagName) => {
    const element = document.createElement(tagName);

    expect(isExcludedSubtreeRoot(element)).toBe(true);
  });

  it.each(ALLOWED_TAG_NAMES)("allows ordinary <%s> elements", (tagName) => {
    const element = document.createElement(tagName);

    expect(isExcludedSubtreeRoot(element)).toBe(false);
  });

  it.each([
    ["hidden", ""],
    ["hidden", "until-found"],
    ["inert", ""],
    ["aria-hidden", "true"],
    ["aria-hidden", " TRUE "],
    ["contenteditable", ""],
    ["contenteditable", "true"],
    ["contenteditable", "plaintext-only"],
    [EXCLUDED_SUBTREE_ATTRIBUTE, ""],
    [EXCLUDED_SUBTREE_ATTRIBUTE, "false"],
  ] as const)("excludes an element with %s=%j", (attribute, value) => {
    const element = document.createElement("div");
    element.setAttribute(attribute, value);

    expect(isExcludedSubtreeRoot(element)).toBe(true);
  });

  it.each([
    ["aria-hidden", "false"],
    ["contenteditable", "false"],
    ["contenteditable", " FALSE "],
  ] as const)("does not exclude an element with %s=%j", (attribute, value) => {
    const element = document.createElement("div");
    element.setAttribute(attribute, value);

    expect(isExcludedSubtreeRoot(element)).toBe(false);
  });

  it("does not rely on CSS classes or layout reads", () => {
    const element = document.createElement("div");
    element.className = "hidden d-none";

    expect(isExcludedSubtreeRoot(element)).toBe(false);
    expect(isElementExcluded(element)).toBe(false);
  });
});

describe("isElementExcluded", () => {
  it("excludes descendants of an excluded subtree", () => {
    const wrapper = document.createElement("div");
    wrapper.setAttribute(EXCLUDED_SUBTREE_ATTRIBUTE, "");
    const section = document.createElement("section");
    const button = document.createElement("button");
    section.append(button);
    wrapper.append(section);
    document.body.append(wrapper);

    expect(isExcludedSubtreeRoot(button)).toBe(false);
    expect(isElementExcluded(button)).toBe(true);
  });

  it("allows elements under ordinary ancestors", () => {
    const main = document.createElement("main");
    const section = document.createElement("section");
    const button = document.createElement("button");
    section.append(button);
    main.append(section);
    document.body.append(main);

    expect(isElementExcluded(button)).toBe(false);
  });

  it("treats a hidden ancestor as excluded for nested descendants", () => {
    const card = document.createElement("div");
    card.setAttribute("aria-hidden", "true");
    const link = document.createElement("a");
    card.append(link);

    expect(isElementExcluded(link)).toBe(true);
  });

  it("walks across an open shadow root to an excluded host", () => {
    const host = document.createElement("div");
    host.setAttribute(EXCLUDED_SUBTREE_ATTRIBUTE, "");
    const shadow = host.attachShadow({ mode: "open" });
    const button = document.createElement("button");
    shadow.append(button);

    expect(isElementExcluded(button)).toBe(true);
  });
});
