// Build dist/tei-index.json: what the schema view needs to know about TEI itself
// (its modules, elements, attribute classes and attributes), from p5subset.xml of
// one TEI release. Run by build.mjs when the index is missing or for another release.
//
//   node scripts/tei-index.mjs [path/to/p5subset.xml]
//
// Without a path, p5subset.xml of TEI_RELEASE is downloaded from the TEI Vault and
// kept in .cache/. The TEI Guidelines are © the TEI Consortium, under CC BY 3.0 and
// the BSD 2-Clause licence.
import { parse } from "@xml-tools/parser";
import { buildAst } from "@xml-tools/ast";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

export const TEI_RELEASE = "4.12.0";
export const INDEX_FILE = "dist/tei-index.json";
/** Goes up when the index's shape changes, so an index already built is rebuilt. */
export const INDEX_FORMAT = 3;

const local = (name) => (name ?? "").replace(/^.*:/, "");
const attr = (el, key) => el.attributes.find((a) => a.key === key)?.value ?? undefined;
const children = (el, name) => el.subElements.filter((c) => local(c.name) === name);
const child = (el, name) => children(el, name)[0];

function text(el) {
  let out = "";
  // textContents and subElements are separate lists: walk the source order by offset
  const parts = [
    ...(el.textContents ?? []).map((t) => ({ at: t.position.startOffset, text: t.text ?? "" })),
    ...el.subElements.map((c) => ({ at: c.position.startOffset, text: text(c) })),
  ].sort((a, b) => a.at - b.at);
  for (const p of parts) out += p.text;
  return out;
}

const clean = (s) => s
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&")
  .replace(/\s+/g, " ").trim();

/** The English description: a desc in English, or without a language. */
function english(el, name = "desc") {
  const all = children(el, name);
  const hit = all.find((d) => attr(d, "xml:lang") === "en") ?? all.find((d) => !attr(d, "xml:lang"));
  const s = hit ? clean(text(hit)) : "";
  return s || undefined;
}

function datatype(el) {
  const dt = child(el, "datatype");
  if (!dt) return undefined;
  const ref = dt.subElements.find((c) => local(c.name) === "dataRef");
  const name = ref ? attr(ref, "key") ?? attr(ref, "name") : undefined;
  const max = attr(dt, "maxOccurs");
  return name ? name + (max && max !== "1" ? "+" : "") : undefined;
}

function attDef(el) {
  const def = { ident: attr(el, "ident") };
  const mode = attr(el, "mode");
  if (mode && mode !== "add") def.mode = mode;
  if (mode === "delete") return def;
  const usage = attr(el, "usage");
  if (usage) def.usage = usage;
  const desc = english(el);
  if (desc) def.desc = desc;
  const type = datatype(el);
  if (type) def.type = type;
  const vl = child(el, "valList");
  if (vl) {
    def.values = {
      type: attr(vl, "type") ?? "open",
      items: children(vl, "valItem").map((item) => {
        const d = english(item) ?? english(item, "gloss");
        const ident = attr(item, "ident");
        return d && d !== ident ? [ident, d] : [ident];
      }),
    };
  }
  return def;
}

/** Attributes of an attList, nested choice lists included. */
function attList(spec) {
  const atts = [], refs = [];
  const walk = (list) => {
    for (const c of list.subElements) {
      const n = local(c.name);
      if (n === "attDef") atts.push(attDef(c));
      else if (n === "attRef") refs.push([attr(c, "class"), attr(c, "key") ?? attr(c, "name")]);
      else if (n === "attList") walk(c);
    }
  };
  for (const list of children(spec, "attList")) walk(list);
  return { atts, refs };
}

/** The attribute classes a spec is a member of. */
function attClasses(spec) {
  const cl = child(spec, "classes");
  return cl ? children(cl, "memberOf").map((m) => attr(m, "key")).filter((k) => k?.startsWith("att.")) : [];
}

/** A model class: what it is for, and the model classes it belongs to in turn. */
function modelEntry(spec) {
  const e = {};
  const desc = english(spec);
  if (desc) e.desc = desc;
  const cl = child(spec, "classes");
  const sup = cl ? children(cl, "memberOf").map((m) => attr(m, "key")).filter((k) => k?.startsWith("model.")) : [];
  if (sup.length) e.classes = sup;
  return e;
}

/** The source being indexed, for verbatim slices of it. */
let SOURCE = "";

/** The inner XML of an element as written, its common indentation removed. */
function innerXml(el) {
  const first = [...(el.subElements ?? []), ...(el.textContents ?? [])].sort((a, b) => a.position.startOffset - b.position.startOffset);
  if (!first.length) return "";
  const start = first[0].position.startOffset, end = Math.max(...first.map((c) => c.position.endOffset)) + 1;
  const lines = SOURCE.slice(start, end).replace(/^\s*\n/, "").replace(/\s+$/, "").split("\n");
  const indents = lines.slice(1).filter((l) => l.trim()).map((l) => /^ */.exec(l)[0].length);
  const cut = indents.length ? Math.min(...indents) : 0;
  return [lines[0].trim(), ...lines.slice(1).map((l) => l.slice(cut))].join("\n").trim();
}

/** Model classes an element belongs to, and its content model as TEI writes it. */
function structure(spec, e) {
  const cl = child(spec, "classes");
  const models = cl ? children(cl, "memberOf").map((m) => attr(m, "key")).filter((k) => k?.startsWith("model.")) : [];
  if (models.length) e.models = models;
  const content = child(spec, "content");
  if (content) e.content = innerXml(content);
  return e;
}

function entry(spec) {
  const e = { module: attr(spec, "module") };
  const gloss = english(spec, "gloss");
  if (gloss) e.gloss = gloss;
  const desc = english(spec);
  if (desc) e.desc = desc;
  const classes = attClasses(spec);
  if (classes.length) e.classes = classes;
  const { atts, refs } = attList(spec);
  if (atts.length) e.atts = atts;
  if (refs.length) e.attRefs = refs;
  return e;
}

export function buildIndex(xml, release) {
  SOURCE = xml;
  const { cst, tokenVector, parseErrors } = parse(xml);
  if (parseErrors.length) throw new Error("p5subset.xml does not parse: " + parseErrors[0].message);
  const index = { release, format: INDEX_FORMAT, modules: {}, elements: {}, classes: {}, models: {} };
  const walk = (el) => {
    const n = local(el.name);
    if (n === "moduleSpec") {
      index.modules[attr(el, "ident")] = { desc: english(el), elements: [] };
    } else if (n === "elementSpec") {
      index.elements[attr(el, "ident")] = structure(el, entry(el));
    } else if (n === "classSpec" && attr(el, "type") === "atts") {
      index.classes[attr(el, "ident")] = entry(el);
    } else if (n === "classSpec" && attr(el, "type") === "model") {
      index.models[attr(el, "ident")] = modelEntry(el);
    } else if (n === "egXML") {
      return;
    }
    el.subElements.forEach(walk);
  };
  walk(buildAst(cst, tokenVector).rootElement);
  for (const [ident, e] of Object.entries(index.elements).sort(([a], [b]) => a.localeCompare(b))) {
    (index.modules[e.module] ??= { elements: [] }).elements.push(ident);
  }
  return index;
}

async function source(path) {
  if (path) return readFileSync(path, "utf8");
  const cached = `.cache/p5subset-${TEI_RELEASE}.xml`;
  if (!existsSync(cached)) {
    const url = `https://www.tei-c.org/Vault/P5/${TEI_RELEASE}/xml/tei/odd/p5subset.xml`;
    console.log(`downloading ${url}`);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url}: ${res.status}`);
    mkdirSync(".cache", { recursive: true });
    writeFileSync(cached, await res.text());
  }
  return readFileSync(cached, "utf8");
}

/** Write the index unless it is there already for this release. */
export async function ensureIndex(path) {
  if (!path && existsSync(INDEX_FILE)) {
    try {
      const old = JSON.parse(readFileSync(INDEX_FILE, "utf8"));
      if (old.release === TEI_RELEASE && old.format === INDEX_FORMAT) return;
    } catch { /* rebuild */ }
  }
  const index = buildIndex(await source(path), TEI_RELEASE);
  mkdirSync("dist", { recursive: true });
  writeFileSync(INDEX_FILE, JSON.stringify(index));
  console.log(`${INDEX_FILE}: TEI ${TEI_RELEASE}, ${Object.keys(index.modules).length} modules, ${Object.keys(index.elements).length} elements`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await ensureIndex(process.argv[2]);
}
