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
 * them literal), and character references to the characters they stand in for
 * (`&#34;` for `"`, as eXist writes it; `&#60;`, `&#38;`, ...). Other character
 * references stay as written, so the form shows and writes back `&#x2197;` rather
 * than an arrow; escapeXmlAttr keeps them. One pass, so `&amp;#34;` stays `&#34;`.
 */
export function unescapeXmlAttr(value: string): string {
  const entities: Record<string, string> = { quot: '"', lt: "<", gt: ">", apos: "'", amp: "&" };
  const markup: Record<number, string> = { 34: '"', 38: "&", 39: "'", 60: "<", 62: ">" };
  return value.replace(/&(?:(quot|lt|gt|apos|amp)|#(\d+)|#x([0-9a-fA-F]+));/g, (ref, name?: string, dec?: string, hex?: string) => {
    if (name) return entities[name];
    const code = dec !== undefined ? parseInt(dec, 10) : parseInt(hex!, 16);
    return markup[code] ?? ref;
  });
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
 * A `<desc>` as the form shows it: without whitespace at its start and end, and
 * without the indentation after each line break; the line breaks stay. Undefined
 * when nothing is left.
 */
export function trimText(s: string): string | undefined {
  return s.trim().replace(/[ \t]*\n[ \t]*/g, "\n") || undefined;
}

/**
 * Code (a parameter's XPath, an `<outputRendition>`'s CSS) as the form shows it:
 * trimmed, and its lines after the first moved left by the indentation they share,
 * but by no more than `max` characters, the indentation the editor writes them
 * with. Indentation the author added on top, as in a `return` clause, stays.
 */
export function dedentText(s: string, max: number): string | undefined {
  const lines = s.split("\n");
  const rest = lines.slice(1).filter((l) => l.trim());
  const common = rest.length ? Math.min(...rest.map((l) => /^[ \t]*/.exec(l)![0].length)) : 0;
  const strip = Math.min(common, max);
  return [lines[0], ...lines.slice(1).map((l) => (l.trim() ? l.slice(strip) : ""))].join("\n").trim() || undefined;
}

/** Text for the file: lines after the first indented by `indent`. */
export function indentText(desc: string, indent: string): string {
  return desc.replace(/\n(?=.)/g, `\n${indent}`);
}

/**
 * Line breaks and tabs in an attribute value as character references: a parser
 * turns them into spaces when they are written as they are (eXist does on store).
 */
export function encodeAttrBreaks(value: string): string {
  return value.replace(/\r?\n/g, "&#10;").replace(/\t/g, "&#9;");
}

/** Line breaks and tabs written as character references, as the characters. */
export function decodeAttrBreaks(value: string): string {
  return value.replace(/&#(?:10|x0*[aA]);/g, "\n").replace(/&#(?:9|x0*9);/g, "\t");
}

/**
 * The text for @xml-tools/parser, which fails on a processing instruction spread
 * over several lines (an `<?xml-model ...?>` often is): their line breaks and
 * tabs become spaces. Offsets stay the same.
 */
export function forParser(text: string): string {
  return text.replace(/<\?[\s\S]*?\?>/g, (pi) => pi.replace(/[\r\n\t]/g, " "));
}
