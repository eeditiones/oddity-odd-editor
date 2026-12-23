// The schema side of an ODD that the schema view edits: `<moduleRef>`s and the
// `<attDef>`s of an elementSpec's `<attList>`. Parsing and serializing; the text
// edits are in oddSplice.ts and schemaEdit.ts.
import type { XMLElement } from "@xml-tools/ast";
import type { AttDef, ClassesEdit, ModuleRef, RawChild, ValItem, ValList } from "./oddTypes.ts";
import { attr, escapeXmlAttr, indentText, innerXml, localName, trimText } from "./xmlUtils.ts";

/** The `<moduleRef>`s directly in `<schemaSpec>`. */
export function parseModuleRefs(schemaSpec: XMLElement): ModuleRef[] {
  return schemaSpec.subElements
    .filter((c) => localName(c.name) === "moduleRef")
    .map((el) => {
      const ref: ModuleRef = { key: attr(el, "key") };
      const include = words(attr(el, "include"));
      const except = words(attr(el, "except"));
      if (include) ref.include = include;
      if (except) ref.except = except;
      if (el.position) ref.range = { start: el.position.startOffset, end: el.position.endOffset + 1 };
      return ref;
    });
}

function words(value?: string): string[] | undefined {
  const list = value?.trim().split(/\s+/).filter(Boolean);
  return list?.length ? list : undefined;
}

/** The first `<attList>` directly in `el`. */
export function attListOf(el: XMLElement): XMLElement | undefined {
  return el.subElements.find((c) => localName(c.name) === "attList");
}

/** The `<attDef>`s of an elementSpec's `<attList>`; undefined when it has none. */
export function parseAttList(text: string, spec: XMLElement): AttDef[] | undefined {
  const list = attListOf(spec);
  return list ? attDefsOf(list).map((d) => parseAttDef(text, d)) : undefined;
}

export function attDefsOf(list: XMLElement): XMLElement[] {
  return list.subElements.filter((c) => localName(c.name) === "attDef");
}

const OWN_ATTDEF_ATTRS = new Set(["ident", "mode", "usage"]);

export function parseAttDef(text: string, el: XMLElement): AttDef {
  const def: AttDef = { ident: attr(el, "ident") ?? "" };
  const mode = attr(el, "mode");
  const usage = attr(el, "usage");
  if (mode) def.mode = mode;
  if (usage) def.usage = usage;
  const attrs = el.attributes
    .filter((a) => !OWN_ATTDEF_ATTRS.has(a.key ?? "") && a.value !== null)
    .map((a) => [a.key!, attr(el, a.key!) ?? ""] as [string, string]);
  if (attrs.length) def.attrs = attrs;
  const children: RawChild[] = [];
  for (const c of el.subElements) {
    const name = localName(c.name);
    if (name === "desc" && def.desc === undefined && !attr(c, "xml:lang")) {
      def.desc = trimText(innerXml(text, c)) ?? "";
    } else if (name === "valList" && !def.valList) {
      def.valList = parseValList(text, c);
    } else {
      children.push(rawChild(text, c));
    }
  }
  if (def.desc === "") delete def.desc;
  if (children.length) def.children = children;
  def.range = { start: el.position.startOffset, end: el.position.endOffset + 1 };
  return def;
}

function parseValList(text: string, el: XMLElement): ValList {
  const list: ValList = { items: [] };
  const type = attr(el, "type");
  const mode = attr(el, "mode");
  if (type) list.type = type;
  if (mode) list.mode = mode;
  for (const c of el.subElements) {
    if (localName(c.name) !== "valItem") continue;
    const item: ValItem = { ident: attr(c, "ident") ?? "" };
    const itemMode = attr(c, "mode");
    if (itemMode) item.mode = itemMode;
    const children: RawChild[] = [];
    for (const d of c.subElements) {
      if (localName(d.name) === "desc" && item.desc === undefined && !attr(d, "xml:lang")) {
        item.desc = trimText(innerXml(text, d)) ?? "";
      } else {
        children.push(rawChild(text, d));
      }
    }
    if (item.desc === "") delete item.desc;
    if (children.length) item.children = children;
    list.items.push(item);
  }
  return list;
}

/** An element's source, its lines after the first without its own line's indentation. */
export function rawChild(text: string, el: XMLElement): RawChild {
  const start = el.position.startOffset;
  const lineStart = text.lastIndexOf("\n", start - 1) + 1;
  const indent = /^[ \t]*/.exec(text.slice(lineStart, start))![0];
  const xml = text.slice(start, el.position.endOffset + 1)
    .split("\n")
    .map((line, i) => (i > 0 && line.startsWith(indent) ? line.slice(indent.length) : line))
    .join("\n");
  return { name: localName(el.name), xml };
}

// ── serializing ───────────────────────────────────────────────────────────

/** Children the content models of attDef and valItem put before the `<desc>`. */
const BEFORE_DESC = new Set(["gloss", "altIdent", "equiv"]);
/** Children an attDef has after its `<valList>`. */
const AFTER_VALLIST = new Set(["exemplum", "remarks"]);

/** A whole `<attList>`, ending in a newline. */
/** A `<classes>` at `indent`, ending in a newline. */
export function serializeClasses(indent: string, unit: string, c: ClassesEdit): string {
  const mode = c.mode ? ` mode="${c.mode}"` : "";
  if (!c.members.length) return `${indent}<classes${mode}/>\n`;
  const members = c.members
    .map((m) => `${indent}${unit}<memberOf key="${escapeXmlAttr(m.key)}"${m.delete ? ' mode="delete"' : ""}/>\n`).join("");
  return `${indent}<classes${mode}>\n${members}${indent}</classes>\n`;
}

/** A `<content>` at `indent` around `inner`, whose lines keep their relative indentation. */
export function serializeContent(indent: string, unit: string, inner: string): string {
  const lines = inner.replace(/\s+$/, "").split("\n").map((l) => (l.trim() ? `${indent}${unit}${l.replace(/\s+$/, "")}` : ""));
  return `${indent}<content>\n${lines.join("\n")}\n${indent}</content>\n`;
}

export function serializeAttList(indent: string, unit: string, defs: AttDef[]): string {
  const inner = defs.map((d) => serializeAttDef(indent + unit, unit, d)).join("");
  return inner ? `${indent}<attList>\n${inner}${indent}</attList>\n` : `${indent}<attList/>\n`;
}

/** One `<attDef>` on lines of its own, ending in a newline. */
export function serializeAttDef(indent: string, unit: string, def: AttDef): string {
  const inner = indent + unit;
  const attrs = [
    ser("ident", def.ident, true),
    ser("mode", def.mode),
    ser("usage", def.usage),
    ...(def.attrs ?? []).map(([k, v]) => ser(k, v, true)),
  ].join("");
  const kept = def.children ?? [];
  const raw = (pick: (c: RawChild) => boolean) =>
    kept.filter(pick).map((c) => `${inner}${indentText(c.xml, inner)}\n`).join("");
  const body =
    raw((c) => BEFORE_DESC.has(c.name)) +
    descLine(inner, unit, def.desc) +
    raw((c) => !BEFORE_DESC.has(c.name) && !AFTER_VALLIST.has(c.name)) +
    (def.valList ? serializeValList(inner, unit, def.valList) : "") +
    raw((c) => AFTER_VALLIST.has(c.name));
  return body ? `${indent}<attDef${attrs}>\n${body}${indent}</attDef>\n` : `${indent}<attDef${attrs}/>\n`;
}

function serializeValList(indent: string, unit: string, list: ValList): string {
  const attrs = ser("type", list.type) + ser("mode", list.mode);
  const items = list.items.map((item) => serializeValItem(indent + unit, unit, item)).join("");
  return items ? `${indent}<valList${attrs}>\n${items}${indent}</valList>\n` : `${indent}<valList${attrs}/>\n`;
}

function serializeValItem(indent: string, unit: string, item: ValItem): string {
  const inner = indent + unit;
  const attrs = ser("ident", item.ident, true) + ser("mode", item.mode);
  const kept = item.children ?? [];
  const raw = (before: boolean) => kept
    .filter((c) => BEFORE_DESC.has(c.name) === before)
    .map((c) => `${inner}${indentText(c.xml, inner)}\n`).join("");
  const body = raw(true) + descLine(inner, unit, item.desc) + raw(false);
  return body ? `${indent}<valItem${attrs}>\n${body}${indent}</valItem>\n` : `${indent}<valItem${attrs}/>\n`;
}

function descLine(indent: string, unit: string, desc?: string): string {
  return desc ? `${indent}<desc>${indentText(desc, indent + unit)}</desc>\n` : "";
}

function ser(name: string, value: string | undefined, always = false): string {
  return value || (always && value !== undefined) ? ` ${name}="${escapeXmlAttr(value ?? "")}"` : "";
}
