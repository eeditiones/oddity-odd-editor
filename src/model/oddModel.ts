import { parse } from "@xml-tools/parser";
import { buildAst, type XMLElement } from "@xml-tools/ast";
import {
  localName,
  attr,
  visit,
  innerXml,
  decodeAttrBreaks,
  dedentText,
  trimText,
  unescapeXmlAttr,
  forParser,
} from "./xmlUtils.ts";
import {
  type OddModel,
  type ClassSpec,
  type ElementSpec,
  type ModelNode,
  type ModelType,
  type Param,
  type Rendition,
  type RawChild,
  isXmlTemplateOutput,
} from "./oddTypes.ts";
import { parseTemplateContent } from "./templateContent.ts";
import { parseAttList, parseModuleRefs, rawChild } from "./schemaParts.ts";

/**
 * Parse an ODD document's `<schemaSpec>` into the editor model. The reverse of
 * {@link serializeElementSpec}; together they round-trip the processing-model
 * subset of an ODD. Element-level `<desc>` and source ranges are captured so the
 * editor can splice individual elementSpecs back without disturbing the rest of
 * the file.
 */
export function parseOdd(text: string): OddModel {
  const { cst, tokenVector } = parse(forParser(text));
  const ast = buildAst(cst as any, tokenVector);

  let schemaSpec: XMLElement | undefined;
  visit(ast, (el) => {
    if (!schemaSpec && localName(el.name) === "schemaSpec") {
      schemaSpec = el;
    }
  });

  const elements = findMetaElements(ast);
  const meta = {
    title: elements.title ? directText(text, elements.title) : undefined,
    titleShort: elements.titleShort ? directText(text, elements.titleShort) : undefined,
    description: elements.description ? directText(text, elements.description) : undefined,
    cssFile: elements.cssRendition ? attr(elements.cssRendition, "source") : undefined,
  } as OddModel["meta"];

  if (!schemaSpec || !schemaSpec.position) {
    return {
      meta,
      elementSpecs: [],
      classSpecs: [],
      modules: [],
      elementSpecIndent: "                ",
      indentUnit: "    ",
      empty: true,
    };
  }

  meta.ident = attr(schemaSpec, "ident");
  meta.source = attr(schemaSpec, "source");
  meta.ns = attr(schemaSpec, "ns");
  meta.start = attr(schemaSpec, "start");

  const elementSpecs: ElementSpec[] = [];
  const classSpecs: ClassSpec[] = [];
  for (const child of schemaSpec.subElements) {
    if (localName(child.name) === "elementSpec") {
      elementSpecs.push(parseElementSpec(text, child));
    } else if (localName(child.name) === "classSpec") {
      classSpecs.push({
        ident: attr(child, "ident") ?? "",
        mode: attr(child, "mode"),
        attributes: parseAttList(text, child),
        range: { start: child.position.startOffset, end: child.position.endOffset + 1 },
      });
    }
  }

  const sp = schemaSpec.position;
  // Start tag spans from the element start to the first '>' on the open tag.
  const startTagEnd = text.indexOf(">", sp.startOffset);
  // A self-closing <schemaSpec … /> has no closing tag of its own: lastIndexOf
  // would find the previous element's, so detect it from the element's source.
  const selfClosing = text.slice(sp.startOffset, sp.endOffset + 1).endsWith("/>");
  const closeStart = selfClosing ? -1 : text.lastIndexOf("</", sp.endOffset);

  const elementSpecIndent =
    elementSpecs.length && elementSpecs[0].range
      ? lineIndent(text, elementSpecs[0].range.start)
      : lineIndent(text, sp.startOffset) + "    ";
  const indentUnit =
    deriveIndentUnit(lineIndent(text, sp.startOffset), elementSpecIndent) ||
    "    ";

  return {
    meta,
    elementSpecs,
    classSpecs,
    modules: parseModuleRefs(schemaSpec),
    metaRange: { start: sp.startOffset, end: startTagEnd + 1 },
    // For a self-closing tag the body ends at the `/` of `/>`, where the
    // closing tag would start once the element is opened up.
    schemaSpecBodyEnd: selfClosing ? sp.endOffset - 1 : closeStart >= 0 ? closeStart : sp.endOffset,
    schemaSpecSelfClosing: selfClosing || undefined,
    elementSpecIndent,
    indentUnit,
  };
}

/**
 * Rewrite a self-closing `<schemaSpec … />` as an open/close pair with an empty
 * body, so elementSpecs and moduleRefs can be inserted into it. The closing tag
 * aligns with the start tag's line. Expects the model from {@link parseOdd}
 * for the same text.
 */
export function expandSchemaSpec(text: string, model: OddModel): string {
  // schemaSpecBodyEnd points at the `/` of `/>` for a self-closing schemaSpec
  const end = model.schemaSpecBodyEnd!;
  const indent = lineIndent(text, model.metaRange!.start);
  const head = text.slice(0, end).replace(/[ \t]+$/, "");
  return `${head}>\n${indent}</schemaSpec>${text.slice(end + 2)}`;
}

export const MODEL_TYPES = new Set(["model", "modelGrp", "modelSequence"]);
const MODELLED_CHILDREN = new Set([
  "param",
  "set-param",
  "outputRendition",
  "model",
  "modelGrp",
  "modelSequence",
  "desc",
  "template",
]);

function parseElementSpec(text: string, el: XMLElement): ElementSpec {
  const models: ModelNode[] = [];
  let hasUnmodeled = false;
  const otherChildren = new Set<string>();
  const kept: RawChild[] = [];
  for (const child of el.subElements) {
    const name = localName(child.name);
    if (MODEL_TYPES.has(name)) {
      const model = parseModel(text, child, name as ModelType);
      if (model.hasUnmodeled) {
        hasUnmodeled = true;
      }
      models.push(model);
    } else if (name !== "desc" && name !== "attList") {
      otherChildren.add(name);
      kept.push({ ...rawChild(text, child), range: { start: child.position.startOffset, end: child.position.endOffset + 1 } });
    }
  }
  const spec: ElementSpec = {
    ident: attr(el, "ident") ?? "",
    mode: attr(el, "mode"),
    desc: directDesc(text, el),
    models,
  };
  const ns = attr(el, "ns");
  if (ns !== undefined) spec.ns = ns;
  if (el.position) {
    spec.range = { start: el.position.startOffset, end: el.position.endOffset + 1 };
  }
  if (hasUnmodeled) {
    spec.hasUnmodeled = true;
  }
  if (otherChildren.size > 0) {
    spec.otherChildren = [...otherChildren];
    spec.kept = kept;
  }
  const attributes = parseAttList(text, el);
  if (attributes) {
    spec.attributes = attributes;
  }
  return spec;
}

/** The rule elements directly under `el`, in document order. */
export function parseModels(text: string, el: XMLElement): ModelNode[] {
  return el.subElements
    .filter((child) => MODEL_TYPES.has(localName(child.name)))
    .map((child) => parseModel(text, child, localName(child.name) as ModelType));
}

function parseModel(
  text: string,
  el: XMLElement,
  type: ModelType
): ModelNode {
  const params: Param[] = [];
  const renditions: Rendition[] = [];
  const models: ModelNode[] = [];
  let hasUnmodeled = false;

  // Code spread over lines is written one step deeper than its own element.
  const outer = lineIndent(text, el.position.startOffset);
  const codeIndent = (child: XMLElement) => {
    const own = lineIndent(text, child.position.startOffset);
    return own.length + (own.startsWith(outer) ? own.length - outer.length : 0);
  };
  for (const child of el.subElements) {
    const name = localName(child.name);
    if (name === "param" || name === "set-param") {
      if (!isEmptyElement(child)) {
        hasUnmodeled = true;
      }
      params.push({
        name: attr(child, "name") ?? "",
        // line breaks in the file (from a hand-written ODD) lose the indentation the
        // file adds; those written as &#10; are the user's, with their indentation
        value: decodeAttrBreaks(dedentText(attr(child, "value") ?? "", codeIndent(child)) ?? ""),
        set: name === "set-param",
      });
    } else if (name === "outputRendition") {
      renditions.push({
        scope: attr(child, "scope"),
        css: dedentText(innerXml(text, child), codeIndent(child)) ?? "",
      });
    } else if (MODEL_TYPES.has(name)) {
      const nested = parseModel(text, child, name as ModelType);
      if (nested.hasUnmodeled) {
        hasUnmodeled = true;
      }
      models.push(nested);
    } else if (!MODELLED_CHILDREN.has(name)) {
      hasUnmodeled = true;
    }
  }

  const sourcerend = attr(el, "useSourceRendition");
  const templateEl = el.subElements.find((c) => localName(c.name) === "template");
  const templateRaw = templateEl ? innerXml(text, templateEl) : undefined;
  // An XML template loses the indentation the file gives its lines, like a
  // parameter's code. A text template (CDATA) is output as it is: its whitespace
  // is the author's and stays.
  const output = attr(el, "output");
  const template = templateRaw === undefined
    ? undefined
    : isXmlTemplateOutput(output) && !templateRaw.trim().startsWith("<![CDATA[")
      ? dedentText(templateRaw, codeIndent(templateEl!))
      : parseTemplateContent(templateRaw);

  const node: ModelNode = {
    type,
    output,
    predicate: optionalBreaks(attr(el, "predicate")),
    behaviour: attr(el, "behaviour"),
    css: attr(el, "cssClass"),
    sourcerend: sourcerend === "true" || sourcerend === "1",
    mode: attr(el, "pb:mode"),
    desc: directDesc(text, el),
    template,
    params,
    renditions,
    models,
  };
  if (hasUnmodeled) {
    node.hasUnmodeled = true;
  }
  return node;
}

/** True when an element has no text content and no child elements. */
function isEmptyElement(el: XMLElement): boolean {
  if (el.subElements.length > 0) {
    return false;
  }
  return !el.textContents.some((t) => (t.text ?? "").trim().length > 0);
}

/**
 * Inner XML of the first direct `<desc>` child, with its whitespace collapsed.
 *
 * Kept as markup rather than flattened text: a `<desc>` may hold phrase-level
 * markup (`<gi>`, `<ref>`) and entity references, and TEI Publisher's own ODDs
 * use both; reading it as text would drop them on the next save. Line breaks
 * and indentation in a `<desc>` only lay out the source, so they are dropped.
 */
export function directDesc(text: string, el: XMLElement): string | undefined {
  const desc = el.subElements.find((c) => localName(c.name) === "desc");
  if (!desc) {
    return undefined;
  }
  return trimText(innerXml(text, desc));
}


/**
 * The direct text of an element as the form shows it: read from the source
 * rather than from the parser's text contents, which drop entity references
 * (`A &amp; B` would read as `A  B`), with the entities decoded and the whole
 * trimmed. Comments and processing instructions between the text are left out.
 * Child elements are not part of the text; the form keeps them verbatim.
 */
function directText(text: string, el: XMLElement): string | undefined {
  if (!el.syntax.openBody) return undefined;
  const start = el.syntax.openBody.endOffset + 1;
  const end = el.syntax.closeBody?.startOffset ?? el.position.endOffset + 1;
  let raw = "";
  let cursor = start;
  for (const child of el.subElements) {
    raw += text.slice(cursor, child.position.startOffset);
    cursor = child.position.endOffset + 1;
  }
  raw += text.slice(cursor, end);
  const txt = unescapeXmlAttr(raw.replace(/<!--[\s\S]*?-->/g, "").replace(/<\?[\s\S]*?\?>/g, "")).trim();
  return txt || undefined;
}

/** The header elements the metadata form reads and writes. */
export interface MetaElements {
  fileDesc?: XMLElement;
  titleStmt?: XMLElement;
  /** The first `<title>` that is not the short one. */
  title?: XMLElement;
  titleShort?: XMLElement;
  /** The `<desc>` inside the main title, where the old editor's description lived. */
  description?: XMLElement;
  tagsDecl?: XMLElement;
  /** The `<rendition>` carrying the external CSS file. */
  cssRendition?: XMLElement;
}

/**
 * The elements of the teiHeader the metadata is kept in: the first `fileDesc`,
 * `titleStmt` and `tagsDecl` in document order, and within them the title, the
 * short title, the description and the CSS rendition. Scoped to the header
 * rather than the whole document, so a `<title>` or `<rendition>` inside a
 * template in the body is never mistaken for the ODD's own metadata — the form
 * would otherwise edit template content. Shared by {@link parseOdd} and the
 * edits in metaEdit.ts, so the form always shows what it writes.
 */
export function findMetaElements(ast: any): MetaElements {
  const found: MetaElements = {};
  visit(ast, (el) => {
    const name = localName(el.name);
    if (!found.fileDesc && name === "fileDesc") found.fileDesc = el;
    else if (!found.titleStmt && name === "titleStmt") found.titleStmt = el;
    else if (!found.tagsDecl && name === "tagsDecl") found.tagsDecl = el;
  });
  const ts = found.titleStmt;
  if (ts) {
    for (const child of ts.subElements) {
      if (localName(child.name) !== "title") continue;
      if (attr(child, "type") === "short") found.titleShort ??= child;
      else found.title ??= child;
    }
    const desc = found.title?.subElements.find((c) => localName(c.name) === "desc");
    if (desc) found.description = desc;
  }
  const td = found.tagsDecl;
  if (td) {
    found.cssRendition = td.subElements.find(
      (c) => localName(c.name) === "rendition" && attr(c, "source"),
    );
  }
  return found;
}

/** Leading whitespace of the line containing the given offset. */
function lineIndent(text: string, offset: number): string {
  const lineStart = text.lastIndexOf("\n", offset - 1) + 1;
  const ws = /^[ \t]*/.exec(text.slice(lineStart, offset));
  return ws ? ws[0] : "";
}

/** The extra indentation one nesting level adds, given outer and inner indents. */
function deriveIndentUnit(outer: string, inner: string): string {
  if (inner.startsWith(outer) && inner.length > outer.length) {
    return inner.slice(outer.length);
  }
  return "";
}

function optionalBreaks(value: string | undefined): string | undefined {
  return value === undefined ? undefined : decodeAttrBreaks(value);
}
