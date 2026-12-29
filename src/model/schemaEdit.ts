// ── text edits for the schema view's module choices ───────────────────────
// Like edit.ts: each takes the whole ODD text and returns the new text, and
// only the `<moduleRef>` concerned is rewritten.
import { parse } from "@xml-tools/parser";
import { buildAst } from "@xml-tools/ast";
import { parseOdd, expandSchemaSpec } from "./oddModel.ts";
import type { ModuleRef } from "./oddTypes.ts";
import { escapeXmlAttr } from "./xmlUtils.ts";

/** Lines longer than this get their include/except list wrapped. */
const WIDTH = 100;

/** Which elements of a module the ODD takes: all, only some, all but some. */
export type ModuleChoice = { include?: string[]; except?: string[] };

/**
 * Set the `<moduleRef>` for module `key`: null removes it, otherwise it is added
 * or its include/except lists replaced. Returns the text unchanged when nothing differs.
 */
export function setModuleRef(text: string, key: string, choice: ModuleChoice | null): string {
  const model = parseOdd(text);
  if (model.empty || model.xmlError || !model.metaRange) return text;
  // A self-closing <schemaSpec … /> has no body to insert into: open it up first.
  if (model.schemaSpecSelfClosing && choice) {
    return setModuleRef(expandSchemaSpec(text, model), key, choice);
  }
  const ref = model.modules.find((m) => m.key === key);
  if (!choice) return ref?.range ? removeLines(text, ref.range) : text;
  const include = choice.include?.length ? choice.include : undefined;
  const except = !include && choice.except?.length ? choice.except : undefined;
  if (ref && same(ref.include, include) && same(ref.except, except)) return text;

  if (ref?.range) {
    const { start, end } = ref.range;
    const indent = lineIndent(text, start);
    const xml = moduleRefXml(indent, model.indentUnit, text.slice(start, end), key, include, except);
    return text.slice(0, start) + xml + text.slice(end);
  }
  const indent = model.elementSpecIndent;
  const line = indent + moduleRefXml(indent, model.indentUnit, undefined, key, include, except) + "\n";
  const at = insertAt(text, model.modules, model.metaRange.end, key);
  return text.slice(0, at) + line + text.slice(at);
}

/**
 * What a module's elements become when `element` is switched on or off: the
 * include or except list, whichever is shorter, as Roma writes it. `all` is the
 * module's elements in TEI; names TEI doesn't know are kept in an include list.
 * Null when the module is left with no elements.
 */
export function toggleElement(ref: ModuleRef | undefined, all: string[], element: string, on: boolean): ModuleChoice | null {
  const current = new Set(chosen(ref, all));
  if (on) current.add(element);
  else current.delete(element);
  if (current.size === 0) return null;
  const taken = all.filter((e) => current.has(e));
  const unknown = [...current].filter((e) => !all.includes(e));
  if (taken.length === all.length && !unknown.length) return {};
  const left = all.filter((e) => !current.has(e));
  if (!unknown.length && left.length < taken.length) {
    return { except: keepOrder(ref?.except, left) };
  }
  return { include: keepOrder(ref?.include, [...taken, ...unknown]) };
}

/** The elements of a module the moduleRef takes. */
export function chosen(ref: ModuleRef | undefined, all: string[]): string[] {
  if (!ref) return [];
  if (ref.include) return ref.include;
  const except = new Set(ref.except ?? []);
  return all.filter((e) => !except.has(e));
}

/**
 * The new list in the order of the old one, new names where they sort in when
 * the old list was sorted, else at the end.
 */
function keepOrder(old: string[] | undefined, list: string[]): string[] {
  if (!old?.length) return [...list].sort(byName);
  const wanted = new Set(list);
  const out = old.filter((e) => wanted.has(e));
  const added = list.filter((e) => !old.includes(e));
  const sorted = old.every((e, i) => i === 0 || byName(old[i - 1], e) <= 0);
  if (!sorted) return [...out, ...added];
  return [...out, ...added].sort(byName);
}

const byName = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function same(a?: string[], b?: string[]): boolean {
  return (a ?? []).join(" ") === (b ?? []).join(" ");
}

/**
 * The `<moduleRef>`, with the attributes it had besides include and except. A
 * long list goes on a line of its own, wrapped and aligned under its first name.
 */
function moduleRefXml(indent: string, unit: string, raw: string | undefined, key: string,
  include?: string[], except?: string[]): string {
  const kept: [string, string][] = raw ? otherAttributes(raw) : [["key", key]];
  const head = `<moduleRef${kept.map(([k, v]) => ` ${k}="${escapeXmlAttr(v)}"`).join("")}`;
  const [name, list] = include ? ["include", include] : except ? ["except", except] : [undefined, []];
  if (!name) return `${head}/>`;
  const oneLine = `${head} ${name}="${list.join(" ")}"/>`;
  if (indent.length + oneLine.length <= WIDTH) return oneLine;
  const attrIndent = indent + unit;
  const cont = attrIndent + " ".repeat(name.length + 2);
  const lines: string[] = [];
  let line = "";
  for (const word of list) {
    if (line && cont.length + line.length + 1 + word.length > WIDTH) {
      lines.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  lines.push(line);
  return `${head}\n${attrIndent}${name}="${lines.join("\n" + cont)}"/>`;
}

/** Attributes of a moduleRef other than include and except, as written. */
function otherAttributes(raw: string): [string, string][] {
  const { cst, tokenVector } = parse(raw);
  const el = buildAst(cst as never, tokenVector).rootElement;
  return (el?.attributes ?? [])
    .filter((a) => a.key && a.key !== "include" && a.key !== "except" && a.value !== null)
    .map((a) => [a.key!, unescape(a.value!)]);
}

function unescape(v: string): string {
  return v.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&apos;/g, "'").replace(/&amp;/g, "&");
}

/**
 * Where a new moduleRef goes: `tei` before the others, any other after the last
 * moduleRef; with none yet, at the top of `<schemaSpec>`.
 */
function insertAt(text: string, modules: ModuleRef[], schemaSpecStartEnd: number, key: string): number {
  const placed = modules.filter((m) => m.range);
  if (placed.length && key !== "tei") {
    const end = placed[placed.length - 1].range!.end;
    const nl = text.indexOf("\n", end);
    return nl < 0 ? end : nl + 1;
  }
  if (placed.length) return lineStart(text, placed[0].range!.start);
  const nl = text.indexOf("\n", schemaSpecStartEnd);
  return nl < 0 ? schemaSpecStartEnd : nl + 1;
}

/** Remove an element and, when it has lines of its own, those lines. */
function removeLines(text: string, range: { start: number; end: number }): string {
  const from = lineStart(text, range.start);
  const ownLine = /^[ \t]*$/.test(text.slice(from, range.start));
  const nl = text.indexOf("\n", range.end);
  const restBlank = nl >= 0 && /^[ \t]*$/.test(text.slice(range.end, nl));
  if (ownLine && restBlank) return text.slice(0, from) + text.slice(nl + 1);
  return text.slice(0, range.start) + text.slice(range.end);
}

const lineStart = (text: string, offset: number) => text.lastIndexOf("\n", offset - 1) + 1;

function lineIndent(text: string, offset: number): string {
  return (/^[ \t]*/.exec(text.slice(lineStart(text, offset), offset)) ?? [""])[0];
}
