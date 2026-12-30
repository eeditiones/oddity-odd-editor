// ── text edits for the ODD's own metadata ──────────────────────────────────
// The fields of the meta panel, as the old TEI Publisher editor showed them:
// title, short title and description in the teiHeader, the base ODD and the
// namespace as schemaSpec attributes, and the external CSS file as a rendition
// in tagsDecl. Like edit.ts, every edit takes the whole ODD text and returns
// the new text, rewriting only what the field owns: child elements inside a
// title (the <desc>, say) and everything around the edited spot stay verbatim.
import { parse } from "@xml-tools/parser";
import { buildAst, type XMLElement } from "@xml-tools/ast";
import { findMetaElements, type MetaElements } from "./oddModel.ts";
import { applyEdits, attributeEdit, lineSpan, type Edit } from "./oddSplice.ts";
import { attr, escapeXmlAttr, forParser, localName, visit } from "./xmlUtils.ts";

/** The fields of the meta panel; the names match the properties of OddMeta. */
export type MetaField = "title" | "titleShort" | "description" | "source" | "ns" | "cssFile";

/** Per field: true when the form can edit it, else why not (shown beside the field). */
export type MetaTargets = Record<MetaField, true | string>;

/**
 * Escape a string for element content. A character reference the user typed
 * (`&#8599;`) is kept as one, as escapeXmlAttr does for attributes; any other
 * `&` is escaped. Reads back through directText's decoding.
 */
const escapeXmlText = (s: string) =>
  s.replace(/&(?!#(?:\d+|x[0-9a-fA-F]+);)/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

interface MetaDoc {
  elements: MetaElements;
  schemaSpec?: XMLElement;
}

/** Parse the ODD and locate the header elements and the schemaSpec. */
function parseMeta(text: string): MetaDoc {
  const { cst, tokenVector } = parse(forParser(text));
  const ast = buildAst(cst as any, tokenVector);
  let schemaSpec: XMLElement | undefined;
  visit(ast, (el) => {
    if (!schemaSpec && localName(el.name) === "schemaSpec") schemaSpec = el;
  });
  return { elements: findMetaElements(ast), schemaSpec };
}

/**
 * Which fields the form can edit in this ODD. A field whose element is missing
 * is editable when the element can be created inside one that is there (a title
 * in an existing titleStmt, say); otherwise the reason is returned for the form
 * to show beside the disabled field.
 */
export function metaTargets(text: string): MetaTargets {
  const { elements, schemaSpec } = parseMeta(text);
  const targets = {} as MetaTargets;
  const editable = (el: XMLElement): true | string =>
    directTextEditable(text, el) ? true : "Contains markup the form doesn't edit; edit it in the source view.";

  targets.title = elements.title
    ? editable(elements.title)
    : elements.titleStmt || elements.fileDesc
      ? true
      : "This ODD has no <titleStmt> or <fileDesc> to put a title in.";
  targets.titleShort = elements.titleShort
    ? editable(elements.titleShort)
    : elements.titleStmt
      ? true
      : "This ODD has no <titleStmt> to put a short title in.";
  targets.description = !elements.title
    ? "Set a title first: the description is written inside the ODD's <title>."
    : elements.description
      ? editable(elements.description)
      : true;
  targets.source = schemaSpec ? true : "This file has no <schemaSpec>.";
  targets.ns = schemaSpec ? true : "This file has no <schemaSpec>.";
  targets.cssFile = elements.tagsDecl
    ? true
    : "This ODD has no <tagsDecl> to put the CSS rendition in.";
  return targets;
}

/**
 * Write one metadata field. `value` is the field's content; what an empty value
 * means depends on the field: it clears the title texts, removes the short
 * title, the description and the base ODD, and removes the namespace — except
 * that an empty namespace with the panel's box checked is written as ns="",
 * which means no namespace at all (as for JATS), so pass undefined to remove
 * the attribute. Returns the text unchanged when there is nothing to do or the
 * spot holds markup the form must not drop.
 */
export function setMetaField(text: string, field: MetaField, value: string | undefined): string {
  const { elements, schemaSpec } = parseMeta(text);
  switch (field) {
    case "source":
    case "ns": {
      if (!schemaSpec) return text;
      // source: empty removes the attribute; ns: undefined removes it, "" writes ns=""
      const v = field === "ns" ? value : value || undefined;
      const edit = attributeEdit(text, schemaSpec, field, v, field === "ns" && v !== undefined);
      return edit ? applyEdits(text, [edit]) : text;
    }
    case "title": {
      if (elements.title) return replaceDirectText(text, elements.title, value ?? "") ?? text;
      if (!value) return text;
      const xml = `<title>${escapeXmlText(value)}</title>`;
      const ts = elements.titleStmt;
      if (ts) {
        const body = bodyBounds(ts);
        if (!body) return text;
        return insertChild(text, ts, ts.subElements[0]?.position.startOffset ?? body.end, xml);
      }
      // no titleStmt yet: open one at the top of fileDesc, where TEI puts it
      const fd = elements.fileDesc;
      const body = fd ? bodyBounds(fd) : undefined;
      if (!fd || !body) return text;
      const indent = childIndent(text, fd);
      const block = `<titleStmt>\n${indent}${indentUnit(text, fd)}<title>${escapeXmlText(value)}</title>\n${indent}</titleStmt>`;
      return insertChild(text, fd, fd.subElements[0]?.position.startOffset ?? body.end, block);
    }
    case "titleShort": {
      const short = elements.titleShort;
      if (short) {
        if (value) return replaceDirectText(text, short, value) ?? text;
        // emptied: drop the element, unless it holds children the form would drop
        if (short.subElements.length) return replaceDirectText(text, short, "") ?? text;
        const ts = elements.titleStmt;
        const body = ts ? bodyBounds(ts) : undefined;
        return ts && body ? removeElement(text, short, body) : text;
      }
      if (!value) return text;
      const ts = elements.titleStmt;
      const body = ts ? bodyBounds(ts) : undefined;
      if (!ts || !body) return text;
      // behind the last title, before whatever follows it or the closing tag
      const titles = ts.subElements.filter((c) => localName(c.name) === "title");
      const last = titles[titles.length - 1];
      const next = last ? ts.subElements[ts.subElements.indexOf(last) + 1] : ts.subElements[0];
      const ref = next ? next.position.startOffset : body.end;
      return insertChild(text, ts, ref, `<title type="short">${escapeXmlText(value)}</title>`);
    }
    case "description": {
      const title = elements.title;
      if (!title) return text;
      const desc = elements.description;
      if (desc) {
        if (value) return replaceDirectText(text, desc, value) ?? text;
        if (desc.subElements.length) return replaceDirectText(text, desc, "") ?? text;
        const body = bodyBounds(title);
        return body ? removeElement(text, desc, body) : text;
      }
      if (!value) return text;
      const body = bodyBounds(title);
      if (!body) return text;
      // before the whitespace that lays out the closing tag, so it stays last
      const tail = /\s*$/.exec(text.slice(body.start, body.end))![0];
      return insertChild(text, title, body.end - tail.length, `<desc>${escapeXmlText(value)}</desc>`);
    }
    case "cssFile": {
      const rendition = elements.cssRendition;
      if (rendition) {
        if (value) {
          const edit = attributeEdit(text, rendition, "source", value);
          return edit ? applyEdits(text, [edit]) : text;
        }
        // emptied: drop the source attribute; remove the rendition when nothing else is left
        const body = bodyBounds(rendition);
        const others = rendition.attributes.filter((a) => a.key !== "source");
        const bare = !others.length && !rendition.subElements.length && !(body && text.slice(body.start, body.end).trim());
        if (bare) {
          const td = elements.tagsDecl;
          const tdBody = td ? bodyBounds(td) : undefined;
          return td && tdBody ? removeElement(text, rendition, tdBody) : text;
        }
        const edit = attributeEdit(text, rendition, "source", undefined);
        return edit ? applyEdits(text, [edit]) : text;
      }
      if (!value) return text;
      const td = elements.tagsDecl;
      const body = td ? bodyBounds(td) : undefined;
      if (!td || !body) return text;
      // the external CSS rendition goes last in tagsDecl, as TEI Publisher writes it
      return insertChild(text, td, body.end, `<rendition source="${escapeXmlAttr(value)}"/>`);
    }
  }
}

/** The content of an element, between its start and end tag; undefined when self-closing. */
function bodyBounds(el: XMLElement): { start: number; end: number } | undefined {
  if (!el.syntax.openBody) return undefined;
  return { start: el.syntax.openBody.endOffset + 1, end: el.syntax.closeBody?.startOffset ?? el.position.endOffset + 1 };
}

/** The gaps of direct content between an element's children, first to last. */
function contentGaps(text: string, el: XMLElement, body: { start: number; end: number }): string[] {
  const gaps: string[] = [];
  let cursor = body.start;
  for (const child of el.subElements) {
    gaps.push(text.slice(cursor, child.position.startOffset));
    cursor = child.position.endOffset + 1;
  }
  gaps.push(text.slice(cursor, body.end));
  return gaps;
}

/** True when the element's direct content is only text and child elements. */
function directTextEditable(text: string, el: XMLElement): boolean {
  const body = bodyBounds(el);
  if (!body) return true; // self-closing: expanded on edit
  return !contentGaps(text, el, body).some((g) => g.includes("<"));
}

/**
 * Replace the direct text of an element, keeping its child elements verbatim.
 * The new text takes the place of the first run of text, with the whitespace
 * around it kept; text between children shrinks to the whitespace that separates
 * them, and whitespace after the last child — the layout before the closing
 * tag — stays. Returns undefined when the content holds anything but text and
 * child elements (a comment, say), which the form must not drop.
 */
function replaceDirectText(text: string, el: XMLElement, value: string): string | undefined {
  const body = bodyBounds(el);
  if (!body) {
    // self-closing: <title/> opens up to take the text, attributes kept
    if (!value) return text;
    const raw = text.slice(el.position.startOffset, el.position.endOffset + 1);
    const open = raw.replace(/\s*\/>$/, ">");
    const name = el.syntax.openName ? text.slice(el.syntax.openName.startOffset, el.syntax.openName.endOffset + 1) : "title";
    return text.slice(0, el.position.startOffset) + `${open}${escapeXmlText(value)}</${name}>` + text.slice(el.position.endOffset + 1);
  }
  const gaps = contentGaps(text, el, body);
  if (gaps.some((g) => g.includes("<"))) return undefined;
  const leadingWs = (s: string) => /^\s*/.exec(s)![0];
  const trailingWs = (s: string) => /\s*$/.exec(s)![0];
  const children = el.subElements;

  let inner: string;
  if (!children.length) {
    inner = leadingWs(gaps[0]) + escapeXmlText(value) + trailingWs(gaps[0]);
  } else {
    const first = gaps[0];
    inner = first.trim()
      ? leadingWs(first) + escapeXmlText(value) + trailingWs(first)
      : escapeXmlText(value) + first;
    for (let i = 0; i < children.length; i++) {
      if (i > 0) inner += trailingWs(gaps[i]);
      inner += text.slice(children[i].position.startOffset, children[i].position.endOffset + 1);
    }
    const tail = gaps[children.length];
    if (!tail.trim()) inner += tail;
  }
  if (inner === text.slice(body.start, body.end)) return text;
  return text.slice(0, body.start) + inner + text.slice(body.end);
}

/** Remove an element, with its whole line when it has one of its own. */
function removeElement(text: string, el: XMLElement, within: { start: number; end: number }): string {
  const span = lineSpan(text, el.position, within.start, within.end);
  return text.slice(0, span.start) + text.slice(span.end);
}

/**
 * Insert `xml` as a child of `parent`, before the content at `ref` (a child's
 * start, or the parent's body end for "last"). In a body laid out over several
 * lines the new child gets a line of its own with the siblings' indentation;
 * in a single-line body it goes inline, separated by a space where needed.
 * `xml` may itself span lines, with its own indentation after the first.
 */
function insertChild(text: string, parent: XMLElement, ref: number, xml: string): string {
  const body = bodyBounds(parent);
  if (!body) return text;
  if (!text.slice(body.start, body.end).includes("\n")) {
    const before = ref > body.start && !/\s/.test(text[ref - 1]) ? " " : "";
    const after = ref < body.end && !/\s/.test(text[ref]) ? " " : "";
    return text.slice(0, ref) + before + xml + after + text.slice(ref);
  }
  const indent = childIndent(text, parent);
  const lineStart = text.lastIndexOf("\n", ref - 1) + 1;
  if (/^[ \t]*$/.test(text.slice(lineStart, ref))) {
    return text.slice(0, lineStart) + indent + xml + "\n" + text.slice(lineStart);
  }
  // ref sits mid-line behind other markup: open a line for the new child
  return text.slice(0, ref) + "\n" + indent + xml + text.slice(ref);
}

/** The indentation a new child of `parent` is written with. */
function childIndent(text: string, parent: XMLElement): string {
  const first = parent.subElements[0];
  return first
    ? lineIndent(text, first.position.startOffset)
    : lineIndent(text, parent.position.startOffset) + indentUnit(text, parent);
}

/** One indentation step inside `parent`, from its first child; four spaces when it has none. */
function indentUnit(text: string, parent: XMLElement): string {
  const own = lineIndent(text, parent.position.startOffset);
  const first = parent.subElements[0];
  if (first) {
    const child = lineIndent(text, first.position.startOffset);
    if (child.startsWith(own) && child.length > own.length) return child.slice(own.length);
  }
  return "    ";
}

function lineIndent(text: string, offset: number): string {
  const lineStart = text.lastIndexOf("\n", offset - 1) + 1;
  return (/^[ \t]*/.exec(text.slice(lineStart, offset)) ?? [""])[0];
}
