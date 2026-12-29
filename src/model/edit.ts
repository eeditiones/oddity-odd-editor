// ── text edits behind the visual ODD editor ────────────────────────────────
// Every edit takes the whole ODD text and returns the new text. Only the
// affected <elementSpec> is rewritten, so formatting elsewhere is kept.
// Adapted from ODDity's oddEditorProvider.ts and elementSpecInsert.ts.
import { parse } from '@xml-tools/parser';
import { buildAst } from '@xml-tools/ast';
import { parseOdd, expandSchemaSpec } from './oddModel.ts';
import { serializeElementSpec } from './oddSerialize.ts';
import { spliceElementSpec } from './oddSplice.ts';
import type { AttDef, ElementSpec, ModelNode, OddModel } from './oddTypes.ts';
import { attr, escapeXmlAttr, forParser, localName, visit } from './xmlUtils.ts';

const escapeXmlText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const DEFAULT_MODEL = (): ModelNode => ({ type: 'model', behaviour: 'inline', params: [], renditions: [], models: [] });

export type EditResult ={ text: string; ident?: string } | { error: string };

/** Rewrite the spec at `index` in place. Returns the text unchanged if nothing differs. */
export function updateSpec(text: string, index: number, spec: ElementSpec): string {
  const model = parseOdd(text), target = model.elementSpecs[index];
  if (model.xmlError || !target?.range) return text;
  // The splice prefixes its result with the line's indent; when other markup
  // precedes the spec on its line, keep that markup and drop the prefix again
  const { start, end } = target.range, indent = lineIndent(text, start);
  const xml = spliceElementSpec(indent, model.indentUnit, spec, text.slice(start, end)).slice(indent.length);
  return text.slice(0, start) + xml + text.slice(end);
}

export function deleteSpec(text: string, index: number): string {
  const target = parseOdd(text).elementSpecs[index];
  if (!target?.range) return text;
  // A spec on lines of its own goes with its indentation and trailing newline
  const lineStart = lineStartOffset(text, target.range.start), ownLine = startsLine(text, target.range.start);
  const start = ownLine ? lineStart : target.range.start;
  const end = target.range.end + (ownLine && text[target.range.end] === '\n' ? 1 : 0);
  return text.slice(0, start) + text.slice(end);
}

/**
 * Add an elementSpec for `ident`. When the parent ODD defines it, its definition
 * is copied in with mode="change"; otherwise a blank model is inserted.
 */
export function addSpec(text: string, ident: string, parentText?: string): EditResult {
  const model = parseOdd(text);
  if (model.empty || model.schemaSpecBodyEnd === undefined) return { error: 'No <schemaSpec> found in this ODD.' };
  const id = ident.trim();
  // a spec with no processing rules yet (e.g. one for the schema only) gets those of the
  // parent ODD, which its own rules would otherwise replace, or else a first model
  const index = model.elementSpecs.findIndex(s => s.ident === id);
  if (index >= 0 && !model.elementSpecs[index].models.length) {
    const { range, ...spec } = model.elementSpecs[index];
    void range;
    const inherited = parentText ? parseOdd(parentText).elementSpecs.find(s => s.ident === id)?.models : undefined;
    return { text: updateSpec(text, index, { ...spec, models: inherited?.length ? inherited : [DEFAULT_MODEL()] }), ident: id };
  }
  const error = validateIdent(id, definedIdents(model));
  if (!id || error) return { error: error ?? 'Enter an element name.' };
  const raw = parentText ? extractElementSpecs(parentText).get(id) : undefined;
  const block = raw
    ? reindentRaw(forceModeChange(raw), lineIndent(parentText!, parentText!.indexOf(raw)), model.elementSpecIndent)
    : serializeElementSpec(model.elementSpecIndent, model.indentUnit,
      { ident: id, mode: 'change', models: [DEFAULT_MODEL()] });
  return { text: insertBeforeSchemaSpecEnd(text, model, block), ident: id };
}

/**
 * Add an elementSpec for the schema view: no processing rules (TEI Publisher then
 * keeps those of the parent ODD), mode="change" for an element TEI defines and
 * mode="add" for a new one, with the attributes given.
 */
export function addSchemaSpec(text: string, ident: string, mode: 'change' | 'add', attributes?: AttDef[], desc?: string,
  parts: Pick<ElementSpec, 'classesEdit' | 'contentEdit'> = {}): EditResult {
  const model = parseOdd(text);
  if (model.empty || model.schemaSpecBodyEnd === undefined) return { error: 'No <schemaSpec> found in this ODD.' };
  const id = ident.trim(), error = validateIdent(id, definedIdents(model));
  if (!id || error) return { error: error ?? 'Enter an element name.' };
  const block = serializeElementSpec(model.elementSpecIndent, model.indentUnit, { ident: id, mode, desc, models: [], attributes, ...parts });
  return { text: insertBeforeSchemaSpecEnd(text, model, block), ident: id };
}

/** A new element: what its elementSpec starts with. */
export interface NewElement {
  ident: string;
  /** Namespace URI; none puts the element in the TEI namespace. */
  ns?: string;
  desc?: string;
  /** Classes it is a member of, model and attribute classes alike. */
  classes: string[];
  /** The body of <content>, e.g. `<macroRef key="macro.phraseSeq"/>`. */
  content?: string;
}

/** Add an elementSpec with mode="add" for an element TEI doesn't have. */
export function addNewElement(text: string, el: NewElement): EditResult {
  const model = parseOdd(text);
  if (model.empty || model.schemaSpecBodyEnd === undefined) return { error: 'No <schemaSpec> found in this ODD.' };
  const id = el.ident.trim(), error = validateIdent(id, definedIdents(model));
  if (!id || error) return { error: error ?? 'Enter an element name.' };
  const indent = model.elementSpecIndent, unit = model.indentUnit, inner = indent + unit;
  const ns = el.ns?.trim() ? ` ns="${escapeXmlAttr(el.ns.trim())}"` : '';
  const lines = [`${indent}<elementSpec ident="${escapeXmlAttr(id)}" mode="add"${ns}>`];
  if (el.desc?.trim()) lines.push(`${inner}<desc>${escapeXmlText(el.desc.trim())}</desc>`);
  if (el.classes.length) {
    lines.push(`${inner}<classes>`);
    for (const key of el.classes) lines.push(`${inner}${unit}<memberOf key="${escapeXmlAttr(key)}"/>`);
    lines.push(`${inner}</classes>`);
  }
  if (el.content) lines.push(`${inner}<content>`, `${inner}${unit}${el.content}`, `${inner}</content>`);
  lines.push(`${indent}</elementSpec>`);
  return { text: insertBeforeSchemaSpecEnd(text, model, lines.join('\n')), ident: id };
}

/** Namespaces the ODD's own added elements use, most used first. */
export function addedNamespaces(text: string): string[] {
  const count = new Map<string, number>();
  for (const m of text.matchAll(/<elementSpec\b[^>]*>/g)) {
    const ns = /\bns="([^"]*)"/.exec(m[0])?.[1];
    if (ns && ns !== 'http://www.tei-c.org/ns/1.0') count.set(ns, (count.get(ns) ?? 0) + 1);
  }
  return [...count].sort((a, b) => b[1] - a[1]).map(([ns]) => ns);
}

/** Insert a copied spec, renaming it if its ident is taken. */
export function pasteSpec(text: string, spec: ElementSpec): EditResult {
  const model = parseOdd(text);
  if (model.empty || model.schemaSpecBodyEnd === undefined) return { error: 'No <schemaSpec> found in this ODD.' };
  const ident = uniqueIdent(spec.ident?.trim() || 'copy', definedIdents(model));
  const xml = serializeElementSpec(model.elementSpecIndent, model.indentUnit, { ...spec, ident });
  return { text: insertBeforeSchemaSpecEnd(text, model, xml), ident };
}

/** Idents the parent ODD defines that this ODD does not yet override. */
export function inheritable(text: string, parentText: string): string[] {
  const defined = definedIdents(parseOdd(text));
  return [...extractElementSpecs(parentText).keys()].filter(id => !defined.has(id)).sort();
}

/**
 * Idents to suggest for new processing rules: the elements the parent ODD defines
 * and those of the schema (`inSchema`), unless this ODD has rules for them already
 * or deletes them. An elementSpec made for the schema only is among them.
 */
export function withoutRules(text: string, parentText?: string, inSchema: string[] = []): string[] {
  const specs = parseOdd(text).elementSpecs;
  const done = new Set(specs.filter(s => s.models.length || s.mode === 'delete').map(s => s.ident));
  const idents = new Set([
    ...(parentText ? extractElementSpecs(parentText).keys() : []),
    ...specs.map(s => s.ident),
    ...inSchema,
  ]);
  return [...idents].filter(id => id && !done.has(id)).sort();
}

export function validateIdent(value: string, defined: Set<string>): string | undefined {
  const v = value.trim();
  if (!v) return undefined;
  if (defined.has(v)) return `An elementSpec with ident "${v}" already exists.`;
  if (!/^[A-Za-z_][\w.-]*(:[A-Za-z_][\w.-]*)?$/.test(v)) return 'Not a valid element name.';
  return undefined;
}

const definedIdents = (model: OddModel) => new Set(model.elementSpecs.map(s => s.ident).filter(Boolean));

function uniqueIdent(base: string, defined: Set<string>): string {
  if (!defined.has(base)) return base;
  let candidate = `${base}_copy`, n = 2;
  while (defined.has(candidate)) candidate = `${base}_copy${n++}`;
  return candidate;
}

// Single-entry memo: the parent ODD rarely changes between calls
let memoText: string | undefined, memoSpecs: Map<string, string> | undefined;

/** Source of each `<elementSpec ident="…">`, keyed by ident. */
export function extractElementSpecs(text: string): Map<string, string> {
  if (text === memoText && memoSpecs) return memoSpecs;
  const { cst, tokenVector } = parse(forParser(text));
  const map = new Map<string, string>();
  visit(buildAst(cst as never, tokenVector), el => {
    if (localName(el.name) !== 'elementSpec') return;
    const ident = attr(el, 'ident'), p = el.position;
    if (ident && !map.has(ident) && p && p.startOffset >= 0) map.set(ident, text.slice(p.startOffset, p.endOffset + 1));
  });
  memoText = text; memoSpecs = map;
  return map;
}

/** Set mode="change" on the start tag only, so template content stays byte-for-byte. */
export function forceModeChange(raw: string): string {
  const gt = raw.indexOf('>');
  if (gt === -1) return raw;
  let open = raw.slice(0, gt);
  if (/\bmode\s*=\s*"[^"]*"/.test(open)) open = open.replace(/\bmode\s*=\s*"[^"]*"/, 'mode="change"');
  else if (/\bident\s*=\s*"[^"]*"/.test(open)) open = open.replace(/(\bident\s*=\s*"[^"]*")/, '$1 mode="change"');
  else open = open.replace(/^(<\s*[\w:]+)/, '$1 mode="change"');
  return open + raw.slice(gt);
}

function reindentRaw(raw: string, parentIndent: string, targetIndent: string): string {
  return raw.split('\n').map((line, i) =>
    i === 0 ? targetIndent + line
      : parentIndent && line.startsWith(parentIndent) ? targetIndent + line.slice(parentIndent.length) : line).join('\n');
}

/**
 * Put a block of lines just before `</schemaSpec>`: on the line above it when
 * the closing tag starts its line, otherwise on lines of its own before it, so
 * the block never lands inside the preceding elementSpec.
 */
function insertBeforeSchemaSpecEnd(text: string, model: OddModel, block: string): string {
  // A self-closing <schemaSpec … /> has no body to insert into: open it up
  // first, then re-parse so all offsets are right again.
  if (model.schemaSpecSelfClosing) {
    const expanded = expandSchemaSpec(text, model);
    return insertBeforeSchemaSpecEnd(expanded, parseOdd(expanded), block);
  }
  const end = model.schemaSpecBodyEnd!;
  if (startsLine(text, end)) {
    const at = lineStartOffset(text, end);
    return text.slice(0, at) + block + '\n' + text.slice(at);
  }
  return text.slice(0, end) + '\n' + block + '\n' + text.slice(end);
}

const lineStartOffset = (text: string, offset: number) => text.lastIndexOf('\n', offset - 1) + 1;

/** True when only whitespace precedes `offset` on its line. */
const startsLine = (text: string, offset: number) => /^[ \t]*$/.test(text.slice(lineStartOffset(text, offset), offset));

function lineIndent(text: string, offset: number): string {
  return (/^[ \t]*/.exec(text.slice(lineStartOffset(text, offset), offset)) ?? [''])[0];
}
