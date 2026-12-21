// What the schema view knows about TEI itself: its modules, elements, attribute
// classes and attributes, from dist/tei-index.json (built by scripts/tei-index.mjs
// from one TEI release's p5subset.xml). Loaded only when the schema view opens.

export interface TeiValues {
  type: string;
  /** [ident, description?] */
  items: [string, string?][];
}

export interface TeiAttribute {
  ident: string;
  /** "delete" or "change" where an element overrides an attribute it inherits. */
  mode?: string;
  usage?: string;
  desc?: string;
  /** Datatype, e.g. teidata.enumerated; a trailing + allows a list of values. */
  type?: string;
  values?: TeiValues;
}

export interface TeiSpec {
  module: string;
  gloss?: string;
  desc?: string;
  /** Attribute classes it is a member of, and so inherits attributes from. */
  classes?: string[];
  atts?: TeiAttribute[];
  /** Elements only: the model classes it belongs to, i.e. where it may occur. */
  models?: string[];
  /** Elements only: the inner XML of its <content>, as TEI writes it. */
  content?: string;
  /** Single attributes taken from a class: [class, attribute]. */
  attRefs?: [string, string][];
}

export interface TeiIndex {
  release: string;
  modules: Record<string, { desc?: string; elements: string[] }>;
  elements: Record<string, TeiSpec>;
  classes: Record<string, TeiSpec>;
  /** Model classes: where an element may occur. `classes` are the model classes they belong to. */
  models?: Record<string, { desc?: string; classes?: string[] }>;
}

/** An attribute an element has, and where it has it from. */
export interface ElementAttribute extends TeiAttribute {
  /** The attribute class it is inherited from; undefined for the element's own. */
  from?: string;
  /**
   * Set when it comes through a class whose module the ODD doesn't use: that
   * module. TEI then leaves the class, and so the attribute, out of the schema.
   */
  missingModule?: string;
}

let loading: Promise<TeiIndex> | undefined;

/**
 * The index: the host's (OddHost.teiIndex) if it has one, else dist/tei-index.json
 * next to this script. Loaded once.
 */
export function loadTeiIndex(fromHost?: () => Promise<TeiIndex>): Promise<TeiIndex> {
  loading ??= (fromHost ? fromHost() : fetchIndex()).catch((e) => {
    loading = undefined;
    throw e;
  });
  return loading;
}

async function fetchIndex(): Promise<TeiIndex> {
  const url = new URL("tei-index.json", import.meta.url);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`The TEI index (${url.pathname}) could not be loaded: ${res.status}`);
  return res.json();
}

/** The elements of a module, sorted. */
export function elementsOf(index: TeiIndex, module: string): string[] {
  return index.modules[module]?.elements ?? [];
}

/** The module an element belongs to. */
export function moduleOf(index: TeiIndex, element: string): string | undefined {
  return index.elements[element]?.module;
}

/**
 * The attributes TEI gives an element: its own first, then those of its attribute
 * classes, depth first, as Roma lists them. An attribute the element deletes is
 * left out; one it changes is merged into the inherited one.
 */
export function attributesOf(index: TeiIndex, element: string, classes?: string[], modules?: Set<string>): ElementAttribute[] {
  // `classes` are the ODD's when it changes them; an element the ODD adds has only those
  const tei = index.elements[element];
  const spec = classes ? { ...(tei ?? { module: "" }), classes } : tei;
  if (!spec) return [];
  const result = new Map<string, ElementAttribute>();
  const deleted = new Set<string>();
  const changes = new Map<string, TeiAttribute>();
  for (const att of spec.atts ?? []) {
    if (att.mode === "delete") deleted.add(att.ident);
    else if (att.mode === "change") changes.set(att.ident, att);
    else result.set(att.ident, { ...att });
  }
  const seen = new Set<string>();
  // `missing`: the module left out that cuts this class off, if one is
  const inherit = (cls: string, only?: string, missing?: string) => {
    const c = index.classes[cls];
    if (!c) return;
    missing ??= modules && c.module && !modules.has(c.module) ? c.module : undefined;
    for (const att of c.atts ?? []) {
      if (only && att.ident !== only) continue;
      if (att.mode === "delete" || deleted.has(att.ident)) continue;
      const had = result.get(att.ident);
      // the same attribute by a path that keeps it wins
      if (had && (missing || !had.missingModule)) continue;
      const change = changes.get(att.ident);
      result.set(att.ident, { ...att, ...dropUndefined(change ?? {}), mode: undefined, from: cls, ...(missing ? { missingModule: missing } : {}) });
    }
    if (only) return;
    for (const sup of c.classes ?? []) {
      if (seen.has(sup)) continue;
      seen.add(sup);
      inherit(sup, undefined, missing);
    }
  };
  for (const [cls, key] of spec.attRefs ?? []) inherit(cls, key);
  for (const cls of spec.classes ?? []) {
    if (seen.has(cls)) continue;
    seen.add(cls);
    inherit(cls);
  }
  return [...result.values()];
}

function dropUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}
