import { type XMLElement, type XMLAttribute, type XMLDocument } from "@xml-tools/ast";

/** Local name of an element/attribute, stripping any namespace prefix. */
export function localName(name: string | null): string {
  if (!name) {
    return "";
  }
  const idx = name.indexOf(":");
  return idx === -1 ? name : name.slice(idx + 1);
}

/**
 * Escape a string for use inside a double-quoted XML attribute value. A
 * character reference the user typed (`&#x2197;`, `&#8599;`) is kept as one,
 * as in the source view; any other `&` is escaped.
 */
export function escapeXmlAttr(value: string): string {
  return value
    .replace(/&(?!#(?:\d+|x[0-9a-fA-F]+);)/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/"/g, "&quot;");
}

/**
 * Decode the predefined XML entities in an attribute value (@xml-tools leaves
 * them literal). Character references stay as written, so the form shows and
 * writes back `&#x2197;` rather than an arrow; escapeXmlAttr keeps them.
 */
export function unescapeXmlAttr(value: string): string {
  return value.replace(
    /&(quot|lt|gt|apos|amp);/g,
    (_, name: string) => {
      const entities: Record<string, string> = {
        quot: '"',
        lt: "<",
        gt: ">",
        apos: "'",
        amp: "&",
      };
      return entities[name];
    }
  );
}

/** Value of an attribute by (full) key, or undefined when absent/empty. */
export function attr(element: XMLElement, key: string): string | undefined {
  const found = element.attributes.find(
    (a: XMLAttribute) => a.key === key && a.value !== null
  );
  const raw = found?.value;
  return raw !== undefined && raw !== null ? unescapeXmlAttr(raw) : undefined;
}

/**
 * Verbatim content between an element's start and end tags. A self-closing
 * element (`<param .../>`) naturally yields "" since the leading-tag strip
 * consumes the whole element.
 */
export function innerXml(text: string, el: XMLElement): string {
  if (!el.position) {
    return "";
  }
  const raw = text.slice(el.position.startOffset, el.position.endOffset + 1);
  return raw.replace(/^<[^>]*>/, "").replace(/<\/[^>]*>\s*$/, "");
}

/** Inner XML of the first direct child with the given local name, verbatim. */
export function childInnerXml(
  text: string,
  el: XMLElement,
  name: string
): string | undefined {
  const child = el.subElements.find((c) => localName(c.name) === name);
  return child ? innerXml(text, child) : undefined;
}

/** Depth-first visit of every element under the given root (inclusive). */
export function visit(
  root: XMLDocument | XMLElement,
  fn: (el: XMLElement) => void
): void {
  const walk = (el: XMLElement) => {
    fn(el);
    for (const child of el.subElements) {
      walk(child);
    }
  };
  const start =
    "rootElement" in root
      ? root.rootElement
        ? [root.rootElement]
        : []
      : [root];
  start.forEach(walk);
}

/** All descendant elements with the given local name, in document order. */
export function findElements(
  root: XMLDocument | XMLElement,
  name: string
): XMLElement[] {
  const result: XMLElement[] = [];
  visit(root, (el) => {
    if (localName(el.name) === name) {
      result.push(el);
    }
  });
  return result;
}

/**
 * Element text as the form shows it (a `<desc>`, the CSS of an `<outputRendition>`):
 * without whitespace at its start and end, and without the indentation after each
 * line break; the line breaks stay. Undefined when nothing is left.
 */
export function trimText(s: string): string | undefined {
  return s.trim().replace(/[ \t]*\n[ \t]*/g, "\n") || undefined;
}

/** Such text for the file: lines after the first indented by `indent`. */
export function indentText(desc: string, indent: string): string {
  return desc.replace(/\n(?=.)/g, `\n${indent}`);
}
