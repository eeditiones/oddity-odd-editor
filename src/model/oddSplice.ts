import { parse } from "@xml-tools/parser";
import { buildAst, type XMLElement } from "@xml-tools/ast";
import { MODEL_TYPES, parseModels } from "./oddModel.ts";
import { type ElementSpec } from "./oddTypes.ts";
import {
  serializeElementSpec,
  serializeModel,
  serializeModels,
} from "./oddSerialize.ts";
import { attr, escapeXmlAttr, indentText, innerXml, localName, trimText } from "./xmlUtils.ts";
import { attDefsOf, attListOf, parseAttDef, serializeAttDef, serializeAttList, serializeClasses, serializeContent } from "./schemaParts.ts";

/**
 * Rewrite an existing `<elementSpec>` in place instead of regenerating it.
 *
 * The form owns the `ident` / `mode` attributes, the element's own `<desc>`,
 * and the tree of `model` / `modelGrp` / `modelSequence` rules. Everything
 * else — `attList`, `content`, `classes`, `constraintSpec`, `remarks`,
 * comments, and attributes the form doesn't know about — is carried over from
 * `raw` byte for byte. An untouched `<desc>` is left as written too, so
 * phrase-level markup and entity references survive. {@link serializeElementSpec}
 * is the whole-cloth counterpart, used when there is no source to preserve
 * (new or pasted specs).
 *
 * Within the run of rules the same idea applies one level down: a rule that
 * still serializes the way its source did is written back from the source, so
 * only the rule the user actually edited is regenerated.
 *
 * `raw` is the exact source slice of the element, from `<elementSpec` through
 * its closing tag; `indent` is the leading whitespace of its line and prefixes
 * the result, matching {@link serializeElementSpec}'s contract.
 */
export function spliceElementSpec(
  indent: string,
  unit: string,
  spec: ElementSpec,
  raw: string
): string {
  const root = parseFragment(raw);
  if (!root?.syntax.openBody) {
    return serializeElementSpec(indent, unit, spec);
  }

  const attributes = [
    attributeEdit(raw, root, "ident", spec.ident, true),
    attributeEdit(raw, root, "mode", spec.mode),
    // only when changed, so an ns written in another style stays as it is
    (attr(root, "ns") || undefined) === (spec.ns || undefined)
      ? undefined
      : attributeEdit(raw, root, "ns", spec.ns),
  ].filter((e): e is Edit => e !== undefined);

  if (root.syntax.isSelfClosing) {
    const tag = applyEdits(raw, attributes);
    const inner = indent + unit;
    const desc = spec.desc ? `${inner}<desc>${spec.desc}</desc>\n` : "";
    const classes = spec.classesEdit ? serializeClasses(inner, unit, spec.classesEdit) : "";
    const content = spec.contentEdit ? serializeContent(inner, unit, spec.contentEdit) : "";
    const atts = spec.attributes?.length ? serializeAttList(inner, unit, spec.attributes) : "";
    const models = serializeModels(inner, unit, spec.models);
    if (!desc && !classes && !content && !atts && !models) {
      return indent + tag;
    }
    // A body is needed for a description or rules, so reopen the tag.
    const open = tag.replace(/\s*\/>$/, ">");
    return `${indent}${open}\n${desc}${classes}${content}${atts}${models}${indent}</${openName(raw, root)}>`;
  }

  const edits = [
    ...attributes,
    ...descEdit(raw, root, indent, unit, spec.desc),
    ...schemaChildEdit(raw, root, indent, unit, "classes",
      spec.classesEdit === undefined ? undefined : spec.classesEdit && serializeClasses(indent + unit, unit, spec.classesEdit),
      (name) => BEFORE_CLASSES.has(name)),
    ...schemaChildEdit(raw, root, indent, unit, "content",
      spec.contentEdit === undefined ? undefined : spec.contentEdit && serializeContent(indent + unit, unit, spec.contentEdit),
      (name) => BEFORE_CLASSES.has(name) || name === "classes"),
    ...attListEdits(raw, root, indent, unit, spec),
    ...modelEdits(raw, root, indent, unit, spec),
  ];
  return indent + applyEdits(raw, edits);
}

/** Children the ODD content model puts after the rules, so rules go in front. */
const AFTER_MODELS = new Set(["exemplum", "remarks", "listRef"]);

export interface Edit {
  start: number;
  /** Exclusive. Equal to `start` for a pure insertion. */
  end: number;
  text: string;
}

export function applyEdits(raw: string, edits: Edit[]): string {
  const ordered = [...edits].sort((a, b) => a.start - b.start);
  let out = "";
  let cursor = 0;
  for (const edit of ordered) {
    if (edit.start < cursor) {
      continue;
    }
    out += raw.slice(cursor, edit.start) + edit.text;
    cursor = edit.end;
  }
  return out + raw.slice(cursor);
}

/**
 * Set, replace, or (when the value is empty) drop an attribute of the start
 * tag. A `required` attribute is written even when empty, so clearing the ident
 * field leaves `ident=""` behind rather than a spec with no ident at all.
 *
 * Exported for the metadata edits in metaEdit.ts, which work on the whole
 * document rather than an elementSpec slice: pass the document text as `raw`
 * and an element parsed from it as `root`, and the offsets line up.
 */
export function attributeEdit(
  raw: string,
  root: XMLElement,
  name: string,
  value?: string,
  required = false
): Edit | undefined {
  const existing = root.attributes.find((a) => a.key === name);
  if (existing) {
    const { startOffset, endOffset } = existing.position;
    if (value || required) {
      return {
        start: startOffset,
        end: endOffset + 1,
        text: `${name}="${escapeXmlAttr(value ?? "")}"`,
      };
    }
    // Take the separating whitespace with it, so the tag doesn't gape.
    let start = startOffset;
    while (start > 0 && (raw[start - 1] === " " || raw[start - 1] === "\t")) {
      start--;
    }
    return { start, end: endOffset + 1, text: "" };
  }
  if (!value && !required) {
    return undefined;
  }
  const last = root.attributes[root.attributes.length - 1];
  const anchor = last
    ? last.position.endOffset + 1
    : root.syntax.openName
      ? root.syntax.openName.endOffset + 1
      : undefined;
  return anchor === undefined
    ? undefined
    : {
        start: anchor,
        end: anchor,
        text: ` ${name}="${escapeXmlAttr(value ?? "")}"`,
      };
}

/**
 * Edit that brings the element's own `<desc>` in line with the form. An
 * untouched description is left exactly as written — including the phrase-level
 * markup and entity references a `<desc>` is allowed to carry.
 */
function descEdit(
  raw: string,
  root: XMLElement,
  indent: string,
  unit: string,
  desc: string | undefined
): Edit[] {
  const bodyStart = root.syntax.openBody!.endOffset + 1;
  const bodyEnd = root.syntax.closeBody?.startOffset ?? raw.length;
  const existing = root.subElements.find((c) => localName(c.name) === "desc");
  const block = desc ? `${indent}${unit}<desc>${indentText(desc, indent + unit + unit)}</desc>\n` : "";

  if (existing) {
    if (trimText(innerXml(raw, existing)) === desc) {
      return [];
    }
    const span = lineSpan(raw, existing.position, bodyStart, bodyEnd);
    const ownLine = span.start === 0 || raw[span.start - 1] === "\n";
    return [
      { ...span, text: ownLine ? block : desc ? `<desc>${indentText(desc, indent + unit + unit)}</desc>` : "" },
    ];
  }
  if (!desc) {
    return [];
  }
  // `<desc>` heads the content model, so a new one goes at the top of the body.
  const at = raw[bodyStart] === "\n" ? bodyStart + 1 : bodyStart;
  return [lineInsert(raw, at, indent, block)];
}

/** Children the ODD content model puts before an elementSpec's `<classes>`. */
const BEFORE_CLASSES = new Set(["gloss", "altIdent", "equiv", "desc"]);

/**
 * Replace, insert or (block null) remove one child of the elementSpec, given as
 * the lines to write; undefined leaves it alone. Only its first occurrence counts.
 */
function schemaChildEdit(
  raw: string,
  root: XMLElement,
  indent: string,
  unit: string,
  name: string,
  block: string | null | undefined,
  before: (name: string) => boolean
): Edit[] {
  if (block === undefined) return [];
  const bodyStart = root.syntax.openBody!.endOffset + 1;
  const bodyEnd = root.syntax.closeBody?.startOffset ?? raw.length;
  const existing = root.subElements.find((c) => localName(c.name) === name);
  if (existing) {
    const span = lineSpan(raw, existing.position, bodyStart, bodyEnd);
    const ownLine = span.start === 0 || raw[span.start - 1] === "\n";
    if (!block) return [{ ...span, text: "" }];
    if (raw.slice(span.start, span.end) === block) return [];
    return [{ ...span, text: ownLine ? block : block.trimStart() }];
  }
  if (!block) return [];
  return [lineInsert(raw, insertOffset(raw, root, bodyStart, bodyEnd, before), indent, block)];
}

/** Children the ODD content model puts before an elementSpec's `<attList>`. */
const BEFORE_ATTLIST = new Set(["gloss", "altIdent", "equiv", "desc", "classes", "content", "valList", "constraintSpec"]);

/**
 * Edits that bring the `<attDef>`s of the element's `<attList>` in line with
 * `spec.attributes`. An attDef that still serializes as its source did is kept
 * verbatim, as rules are; anything else in the attList (`attRef`, a nested
 * `attList`, comments) stays where it is. An attList left with nothing is removed.
 */
function attListEdits(
  raw: string,
  root: XMLElement,
  indent: string,
  unit: string,
  spec: ElementSpec
): Edit[] {
  const bodyStart = root.syntax.openBody!.endOffset + 1;
  const bodyEnd = root.syntax.closeBody?.startOffset ?? raw.length;
  const inner = indent + unit;
  const wanted = spec.attributes ?? [];
  const list = attListOf(root);

  if (!list) {
    if (!wanted.length) return [];
    const at = insertOffset(raw, root, bodyStart, bodyEnd, (name) => BEFORE_ATTLIST.has(name));
    return [lineInsert(raw, at, indent, serializeAttList(inner, unit, wanted))];
  }

  const defs = attDefsOf(list);
  const texts = wanted.map((d) => serializeAttDef(inner + unit, unit, d));
  const keys = defs.map((d) => serializeAttDef(inner + unit, unit, parseAttDef(raw, d)));
  if (texts.join("") === keys.join("")) return [];

  const listSpan = lineSpan(raw, list.position, bodyStart, bodyEnd);
  const others = list.subElements.some((c) => localName(c.name) !== "attDef");
  if (!wanted.length && !others) {
    return [{ ...listSpan, text: "" }];
  }
  if (!list.syntax.openBody || list.syntax.isSelfClosing || !defs.length) {
    if (!others) {
      const ownLine = listSpan.start === 0 || raw[listSpan.start - 1] === "\n";
      const xml = serializeAttList(inner, unit, wanted);
      return [{ ...listSpan, text: ownLine ? xml : xml.trimStart() }];
    }
    // only attRefs and the like so far: the attDefs go after them
    const close = list.syntax.closeBody!.startOffset;
    return [lineInsert(raw, raw.lastIndexOf("\n", close - 1) + 1, inner, texts.join(""))];
  }

  const listStart = list.syntax.openBody.endOffset + 1;
  const listEnd = list.syntax.closeBody?.startOffset ?? list.position.endOffset;
  const spans = defs.map((d) => lineSpan(raw, d.position, listStart, listEnd));
  const start = spans[0].start, end = spans[spans.length - 1].end;
  const interleaved = list.subElements.some((c) =>
    localName(c.name) !== "attDef" && c.position.startOffset < end && c.position.endOffset >= start);
  if (interleaved) {
    return spans.map((span, i) => ({ ...span, text: i === 0 ? texts.join("") : "" }));
  }
  const chunks: Chunk[] = defs.map((_, i) => ({
    gap: i === 0 ? "" : raw.slice(spans[i - 1].end, spans[i].start),
    body: raw.slice(spans[i].start, spans[i].end),
    key: keys[i],
  }));
  return [{ start, end, text: rewriteRules(chunks, texts) }];
}

/**
 * Where a new child goes: after the last child `before` accepts, or else before
 * the first other child, or else on the line above the closing tag.
 */
function insertOffset(
  raw: string,
  root: XMLElement,
  bodyStart: number,
  bodyEnd: number,
  before: (name: string) => boolean
): number {
  let after: number | undefined;
  let first: number | undefined;
  for (const child of root.subElements) {
    const span = lineSpan(raw, child.position, bodyStart, bodyEnd);
    if (before(localName(child.name))) after = span.end;
    else first ??= span.start;
  }
  if (after !== undefined && (first === undefined || after <= first)) return after;
  if (first !== undefined) return first;
  return lineSpan(raw, { startOffset: bodyEnd, endOffset: bodyEnd - 1 }, bodyStart, bodyEnd).start;
}

/** One existing rule, with whatever sits between it and the rule before it. */
interface Chunk {
  /** Comments and blank lines preceding the rule. Empty for the first one. */
  gap: string;
  /** The rule's own lines, verbatim. */
  body: string;
  /** How the rule serializes as parsed, for matching it against a new one. */
  key: string;
}

/** Edits that bring the element's run of rules in line with `spec.models`. */
function modelEdits(
  raw: string,
  root: XMLElement,
  indent: string,
  unit: string,
  spec: ElementSpec
): Edit[] {
  const bodyStart = root.syntax.openBody!.endOffset + 1;
  const bodyEnd = root.syntax.closeBody?.startOffset ?? raw.length;
  const inner = indent + unit;

  // A rule that serializes to nothing (no behaviour yet) is not written out,
  // so it takes no part in the matching either.
  const rules = spec.models
    .map((m) => serializeModel(inner, unit, m))
    .filter((text) => text.length > 0);

  const spans = root.subElements
    .filter((child) => MODEL_TYPES.has(localName(child.name)))
    .map((child) => lineSpan(raw, child.position, bodyStart, bodyEnd));

  if (spans.length === 0) {
    return rules.length > 0
      ? [insertRules(raw, root, indent, bodyStart, bodyEnd, rules.join(""))]
      : [];
  }

  const start = spans[0].start;
  const end = spans[spans.length - 1].end;
  if (hasInterleavedChild(root, start, end)) {
    // Rules with something else in between — invalid ODD, but rewriting the
    // span as a whole would move that something. Cut rule by rule instead.
    return spans.map((span, i) => ({
      ...span,
      text: i === 0 ? rules.join("") : "",
    }));
  }

  const chunks: Chunk[] = parseModels(raw, root).map((model, i) => ({
    gap: i === 0 ? "" : raw.slice(spans[i - 1].end, spans[i].start),
    body: raw.slice(spans[i].start, spans[i].end),
    key: serializeModel(inner, unit, model),
  }));

  return [{ start, end, text: rewriteRules(chunks, rules) }];
}

/**
 * Lay out the new rules over the old ones. A rule that still serializes exactly
 * as the source did is emitted from the source verbatim, so reordering or
 * editing a neighbour never reformats it or strips markup the form can't show.
 * Each old rule's preceding comment travels with it.
 */
function rewriteRules(chunks: Chunk[], rules: string[]): string {
  const taken = chunks.map(() => false);
  const match = rules.map(() => undefined as number | undefined);

  // Identical content first: that pairs a rule with its own source even when
  // the user has moved it up or down the list.
  rules.forEach((text, j) => {
    const i = chunks.findIndex((c, k) => !taken[k] && c.key === text);
    if (i >= 0) {
      taken[i] = true;
      match[j] = i;
    }
  });
  // Then by position, so an edited rule inherits the comment of the rule that
  // used to occupy its slot.
  let next = 0;
  rules.forEach((_, j) => {
    if (match[j] !== undefined) {
      return;
    }
    while (next < chunks.length && taken[next]) {
      next++;
    }
    if (next < chunks.length) {
      taken[next] = true;
      match[j] = next;
    }
  });

  const emitted = chunks.map(() => false);
  const gapOf = (i: number): string => {
    if (emitted[i]) {
      return "";
    }
    emitted[i] = true;
    return chunks[i].gap;
  };

  let out = "";
  rules.forEach((text, j) => {
    const i = match[j];
    if (i === undefined) {
      out += text;
      return;
    }
    out += gapOf(i) + (chunks[i].key === text ? chunks[i].body : text);
  });
  // Comments left over from deleted rules: keep them rather than drop them.
  chunks.forEach((_, i) => {
    out += gapOf(i);
  });
  return out;
}

/** True when a non-rule element sits inside the given range. */
function hasInterleavedChild(
  root: XMLElement,
  start: number,
  end: number
): boolean {
  return root.subElements.some(
    (child) =>
      !MODEL_TYPES.has(localName(child.name)) &&
      child.position.startOffset < end &&
      child.position.endOffset >= start
  );
}

/** Place a first rule into an element that has none. */
function insertRules(
  raw: string,
  root: XMLElement,
  indent: string,
  bodyStart: number,
  bodyEnd: number,
  rules: string
): Edit {
  return lineInsert(
    raw,
    modelInsertOffset(raw, root, bodyStart, bodyEnd),
    indent,
    rules
  );
}

/**
 * An insertion of whole lines. When the insertion point sits mid-line, a break
 * is opened for the block and the remainder of that line — typically the
 * closing tag — is re-indented behind it.
 */
function lineInsert(
  raw: string,
  at: number,
  indent: string,
  block: string
): Edit {
  if (at > 0 && raw[at - 1] !== "\n") {
    const tail = at < raw.length ? indent : "";
    return { start: at, end: at, text: `\n${block}${tail}` };
  }
  return { start: at, end: at, text: block };
}

/** Where a first rule goes: after the last preceding child, before `remarks` & co. */
function modelInsertOffset(
  raw: string,
  root: XMLElement,
  bodyStart: number,
  bodyEnd: number
): number {
  let afterPreceding: number | undefined;
  let beforeFollowing: number | undefined;
  for (const child of root.subElements) {
    const name = localName(child.name);
    if (MODEL_TYPES.has(name)) {
      continue;
    }
    const span = lineSpan(raw, child.position, bodyStart, bodyEnd);
    if (AFTER_MODELS.has(name)) {
      beforeFollowing ??= span.start;
    } else {
      afterPreceding = span.end;
    }
  }
  if (
    afterPreceding !== undefined &&
    (beforeFollowing === undefined || afterPreceding <= beforeFollowing)
  ) {
    return afterPreceding;
  }
  if (beforeFollowing !== undefined) {
    return beforeFollowing;
  }
  // Empty body: on the line above the closing tag.
  return lineSpan(raw, { startOffset: bodyEnd, endOffset: bodyEnd - 1 }, bodyStart, bodyEnd)
    .start;
}

/**
 * Widen an element's range to the whole lines it occupies, so removing it
 * leaves no orphaned indentation or blank line. Whitespace-only neighbours on
 * those lines are absorbed; anything else leaves the range as it was. The
 * result never escapes `[bodyStart, bodyEnd)`, which keeps the enclosing tags
 * safe when an element shares their line.
 *
 * Exported for the metadata edits in metaEdit.ts.
 */
export function lineSpan(
  raw: string,
  position: { startOffset: number; endOffset: number },
  bodyStart: number,
  bodyEnd: number
): { start: number; end: number } {
  const from = position.startOffset;
  const to = position.endOffset + 1;

  let start = from;
  const lineStart = raw.lastIndexOf("\n", from - 1) + 1;
  if (lineStart >= bodyStart && isBlank(raw.slice(lineStart, from))) {
    start = lineStart;
  }

  let end = to;
  const newline = raw.indexOf("\n", to);
  if (newline >= 0 && newline < bodyEnd && isBlank(raw.slice(to, newline))) {
    end = newline + 1;
  }

  return {
    start: Math.min(Math.max(start, bodyStart), bodyEnd),
    end: Math.min(Math.max(end, bodyStart), bodyEnd),
  };
}

function isBlank(text: string): boolean {
  return /^[ \t]*$/.test(text);
}

/** The element's name as written, prefix and all. */
function openName(raw: string, root: XMLElement): string {
  const token = root.syntax.openName;
  return token ? raw.slice(token.startOffset, token.endOffset + 1) : "elementSpec";
}

/** Parse a standalone `<elementSpec>` slice; undefined when it doesn't parse cleanly. */
function parseFragment(raw: string): XMLElement | undefined {
  const { cst, tokenVector, lexErrors, parseErrors } = parse(raw);
  if (lexErrors.length > 0 || parseErrors.length > 0) {
    return undefined;
  }
  return buildAst(cst as any, tokenVector).rootElement ?? undefined;
}
