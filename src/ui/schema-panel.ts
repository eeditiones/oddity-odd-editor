import { LitElement, html, nothing, type TemplateResult } from "lit";
import { live } from "lit/directives/live.js";
import { USAGES, VALLIST_TYPES, type AttDef, type ElementSpec, type ValList } from "../model/oddTypes.ts";
import { validateXmlFragment } from "../model/templateValidation.ts";
import { attributesOf, type ElementAttribute, type TeiIndex } from "../schema/teiIndex.ts";
import { ADD, TRASH } from "./icons.ts";
import "./codemirror.ts";

/** One attribute as the table lists it: what TEI, the parent ODD and this ODD say. */
interface Row {
  ident: string;
  tei?: ElementAttribute;
  /** The parent ODD's attDef, when this ODD has none. */
  parent?: AttDef;
  def?: AttDef;
}

type State = "unchanged" | "changed" | "deleted" | "added" | "inherited";

/**
 * The schema view of one elementSpec: its description, the attributes the element
 * has (from TEI, the parent ODD and this ODD's `<attList>`) with what this ODD
 * does to them, and the parts of the spec the form leaves as they are. Edits
 * change `spec.attributes` in place and send `odd-change`, as the processing view does.
 */
export class SchemaPanel extends LitElement {
  static properties = {
    spec: { attribute: false },
    index: { attribute: false },
    parentSpec: { attribute: false },
    parentName: { attribute: false },
    onReveal: { attribute: false },
    onModule: { attribute: false },
    onDelete: { attribute: false },
  };
  declare spec: ElementSpec;
  declare index?: TeiIndex;
  /** The same element's spec in the parent ODD. */
  declare parentSpec?: ElementSpec;
  declare parentName?: string;
  /** Show the nth of the parts kept as written in the XML source; none when the host can't. */
  declare onReveal?: (n?: number) => void;
  /** Show a TEI module, from the pill naming the element's. */
  declare onModule?: (module: string) => void;
  /** Remove the whole elementSpec; none while the element has none yet. */
  declare onDelete?: () => void;

  /** Rows shown open, by ident. */
  private open = new Set<string>();
  private shownSpec?: ElementSpec;

  createRenderRoot() {
    return this;
  }

  private changed() {
    this.requestUpdate();
    this.dispatchEvent(new CustomEvent("odd-change", { bubbles: true, composed: true }));
  }

  render(): TemplateResult {
    const spec = this.spec;
    if (!spec) return html`<div class="empty-main">Select a module or an element on the left.</div>`;
    if (spec !== this.shownSpec && spec.ident !== this.shownSpec?.ident) this.open.clear();
    this.shownSpec = spec;
    const tei = this.index?.elements[spec.ident];
    return html`
      <div class="spec-head">
        <span class="schema-ident">${spec.ident || "(no ident)"}</span>
        ${spec.mode ? html`<span class="mode-badge ${spec.mode}">${spec.mode}</span>` : nothing}
        ${tei
          ? html`<button class="module-pill" title="TEI module ${tei.module}: show its elements" ?disabled=${!this.onModule}
              @click=${() => this.onModule?.(tei.module)}>${tei.module}</button>`
          : nothing}
        <span class="spacer"></span>
        ${this.onReveal
          ? html`<button class="btn small go-source" title="Show this elementSpec in the XML source" @click=${() => this.onReveal?.()}>Source</button>`
          : nothing}
        ${this.onDelete
          ? html`<button class="icon danger" aria-label="Delete elementSpec"
              title=${spec.models.length ? "Delete this elementSpec, its processing models included" : "Delete this elementSpec"}
              @click=${() => this.onDelete?.()}>${TRASH}</button>`
          : nothing}
      </div>
      ${!tei && this.index && spec.mode !== "add"
        ? html`<div class="note">TEI ${this.index.release} has no element <code>${spec.ident}</code>. An ODD defining a new element gives it mode="add".</div>`
        : nothing}
      ${spec.mode === "delete"
        ? html`<div class="note">This elementSpec removes the element from the schema.</div>`
        : html`${this.descField(spec)}${this.structure(spec)}${this.attributeTable(spec)}`}
      ${this.keptParts(spec)}
    `;
  }

  private descField(spec: ElementSpec): TemplateResult {
    const error = validateXmlFragment(spec.desc ?? "");
    return html`
      <div class="field spec-desc ${error ? "invalid" : ""}">
        <span>Description</span>
        <oddity-cm-field language="xml" .value=${spec.desc ?? ""}
          .placeholder=${teiPlaceholder(this.index?.elements[spec.ident]?.desc)}
          @cm-change=${(e: CustomEvent<string>) => { spec.desc = e.detail || undefined; this.changed(); }}
        ></oddity-cm-field>
        ${error ? html`<div class="field-error" role="alert">${error}</div>` : nothing}
      </div>`;
  }

  private rows(spec: ElementSpec): Row[] {
    const defs = spec.attributes ?? [];
    const parentDefs = this.parentSpec?.attributes ?? [];
    const rows: Row[] = (this.index ? attributesOf(this.index, spec.ident, classesOf(spec)) : []).map((tei) => ({ ident: tei.ident, tei }));
    const byIdent = new Map(rows.map((r) => [r.ident, r]));
    const row = (ident: string) => {
      let r = byIdent.get(ident);
      if (!r) {
        r = { ident };
        rows.push(r);
        byIdent.set(ident, r);
      }
      return r;
    };
    // a new attribute has no name yet: it gets a row of its own
    defs.forEach((def, i) => (row(def.ident || `\0new${i}`).def = def));
    for (const def of parentDefs) {
      const r = row(def.ident);
      if (!r.def) r.parent = def;
    }
    // what the ODDs change first, then TEI's order
    const touched = (r: Row) => (r.def || r.parent ? 0 : 1);
    return rows.map((r, i) => ({ r, i })).sort((a, b) => touched(a.r) - touched(b.r) || a.i - b.i).map(({ r }) => r);
  }

  private state(r: Row): State {
    const def = r.def;
    if (!def) return r.parent ? "inherited" : "unchanged";
    if (def.mode === "delete") return "deleted";
    if (def.mode === "add" || (!def.mode && !r.tei && !r.parent)) return "added";
    return "changed";
  }

  private attributeTable(spec: ElementSpec): TemplateResult {
    const rows = this.rows(spec);
    const changed = rows.filter((r) => r.def).length;
    return html`
      <div class="section-head schema-atts-head">
        <strong>Attributes</strong>
        <span class="att-count">${rows.length}${changed ? html`, ${changed} customized` : nothing}</span>
        <button class="icon" aria-label="Add attribute" title="Add an attribute" @click=${() => this.addAttribute(spec)}>${ADD}</button>
      </div>
      ${!this.index ? html`<div class="note">Loading what TEI defines for this element…</div>` : nothing}
      <div class="att-table">
        ${rows.length === 0 ? html`<div class="empty-models">No attributes.</div>` : rows.map((r) => this.attRow(spec, r))}
      </div>`;
  }

  private attRow(spec: ElementSpec, r: Row): TemplateResult {
    const state = this.state(r);
    const shown = r.def ?? r.parent;
    // an attribute without a usage is optional, in TEI as in an ODD
    const usage = shown?.usage ?? r.tei?.usage ?? "opt";
    const isOpen = this.open.has(r.ident) || (r.def !== undefined && !r.def.ident);
    const toggle = () => {
      if (this.open.has(r.ident)) this.open.delete(r.ident);
      else this.open.add(r.ident);
      this.requestUpdate();
    };
    return html`
      <div class="att ${state} ${isOpen ? "open" : ""}">
        <div class="att-head">
          <button class="twisty" aria-label=${isOpen ? "Close" : "Open"} @click=${toggle}>${isOpen ? "▾" : "▸"}</button>
          <button class="att-name" @click=${toggle}>@${r.def?.ident || r.ident.replace(/^\0.*/, "(new)")}</button>
          <span class="att-from">${r.tei?.from ?? (r.tei ? "own" : "")}</span>
          <span class="att-state ${state}">${state === "inherited" ? `from ${this.parentName ?? "parent"}` : state === "unchanged" ? "" : state}</span>
          <span class="att-values">${this.valuesSummary(r)}</span>
          <select aria-label="usage" ?disabled=${state === "deleted"} @change=${(e: Event) => {
            const def = this.ensureDef(spec, r);
            def.usage = (e.target as HTMLSelectElement).value || undefined;
            this.changed();
          }}>
            ${USAGES.map(([v, label]) => html`<option value=${v} ?selected=${usage === v}>${label}</option>`)}
          </select>
          ${state === "deleted" || state === "changed" || (state === "added" && (r.tei || r.parent))
            ? html`<button class="btn small" title="Undo this ODD's change" @click=${() => this.restore(spec, r)}>Restore</button>`
            : nothing}
          ${state !== "deleted"
            ? html`<button class="icon danger" aria-label="Delete attribute" title=${state === "added" ? "Remove" : "Delete from the schema"}
                @click=${() => this.deleteAttribute(spec, r)}>${TRASH}</button>`
            : nothing}
        </div>
        ${isOpen ? this.attBody(spec, r, state) : nothing}
      </div>`;
  }

  private valuesSummary(r: Row): string {
    const list = r.def?.valList ?? r.parent?.valList;
    if (list) {
      const n = list.items.length;
      return `${list.type ?? "open"} list${list.mode && list.mode !== "replace" ? ` (${list.mode})` : ""}: ${list.items.slice(0, 4).map((i) => i.ident).join(", ")}${n > 4 ? ", …" : ""}`;
    }
    const tv = r.tei?.values;
    if (tv) return `${tv.type} list: ${tv.items.slice(0, 4).map(([i]) => i).join(", ")}${tv.items.length > 4 ? ", …" : ""}`;
    return r.tei?.type ?? "";
  }

  private attBody(spec: ElementSpec, r: Row, state: State): TemplateResult {
    const def = r.def;
    const tei = r.tei;
    const editable = state !== "deleted";
    return html`
      <div class="att-body">
        ${tei?.type ? html`<p class="tei-desc">Datatype <code>${tei.type}</code></p>` : nothing}
        ${editable ? html`
          ${state === "added" && !tei && !r.parent
              ? html`<div class="row"><label class="field name"><span>Name</span>
                  <input type="text" .value=${live(def?.ident ?? "")} @change=${(e: Event) => {
                    const def = this.ensureDef(spec, r);
                    const was = def.ident;
                    def.ident = (e.target as HTMLInputElement).value.trim();
                    this.open.delete(was || r.ident);
                    this.open.add(def.ident);
                    this.changed();
                  }} /></label></div>`
              : nothing}
          ${this.attDesc(spec, r)}
          ${this.valuesEditor(spec, r)}
          ${def?.children?.length
            ? html`<div class="note">Also has ${def.children.map((c) => html`<code>${c.name}</code> `)}, kept as written.</div>`
            : nothing}`
          : html`<div class="note">This ODD removes <code>@${r.ident}</code> from <code>${spec.ident}</code>.</div>`}
      </div>`;
  }

  /** The attribute's own description, as markup like the element's. */
  private attDesc(spec: ElementSpec, r: Row): TemplateResult {
    const value = r.def?.desc ?? r.parent?.desc ?? "";
    const error = validateXmlFragment(value);
    return html`
      <div class="field ${error ? "invalid" : ""}">
        <span>Description</span>
        <oddity-cm-field language="xml" .value=${value} .placeholder=${teiPlaceholder(r.tei?.desc)}
          @cm-change=${(e: CustomEvent<string>) => {
            const d = this.ensureDef(spec, r);
            d.desc = e.detail.trim() ? e.detail : undefined;
            this.changed();
          }}></oddity-cm-field>
        ${error ? html`<div class="field-error" role="alert">${error}</div>` : nothing}
      </div>`;
  }

  private valuesEditor(spec: ElementSpec, r: Row): TemplateResult {
    const list = r.def?.valList ?? r.parent?.valList;
    const tei = r.tei?.values;
    const datalist = `tei-values-${r.ident.replace(/\W/g, "_")}`;
    const edit = (fn: (list: ValList) => void) => {
      const def = this.ensureDef(spec, r);
      def.valList ??= { type: "closed", mode: this.newListMode(r), items: [] };
      fn(def.valList);
      this.changed();
    };
    return html`
      <div class="section values">
        <div class="section-head">
          <strong>Values</strong>
          <select aria-label="value list type" @change=${(e: Event) => {
            const v = (e.target as HTMLSelectElement).value;
            const def = this.ensureDef(spec, r);
            if (!v) delete def.valList;
            else {
              def.valList ??= { mode: this.newListMode(r), items: [] };
              def.valList.type = v;
            }
            this.changed();
          }}>
            <option value="" ?selected=${!list}>${tei ? `as in TEI (${tei.type})` : "any value"}</option>
            ${VALLIST_TYPES.map((t) => html`<option value=${t} ?selected=${list?.type === t}>${t}</option>`)}
          </select>
          ${list && (r.tei || r.parent)
            ? html`<select aria-label="value list mode" title="How the list combines with TEI's" @change=${(e: Event) =>
                edit((l) => { l.mode = (e.target as HTMLSelectElement).value || undefined; })}>
                ${["replace", "add", "change"].map((m) => html`<option value=${m} ?selected=${(list.mode ?? "add") === m}>${m}</option>`)}
              </select>`
            : nothing}
          ${list ? html`<button class="icon" aria-label="Add value" @click=${() => edit((l) => l.items.push({ ident: "" }))}>${ADD}</button>` : nothing}
          ${tei && (!list || list.items.length === 0)
            ? html`<button class="btn small" title="Start from the values TEI suggests" @click=${() =>
                edit((l) => { l.type = l.type ?? tei.type; l.items = tei.items.map(([ident, desc]) => (desc ? { ident, desc } : { ident })); })}>Use TEI's values</button>`
            : nothing}
        </div>
        ${tei ? html`<datalist id=${datalist}>${tei.items.map(([v, d]) => html`<option value=${v}>${d ?? ""}</option>`)}</datalist>` : nothing}
        ${list?.items.map((item, i) => html`
          <div class="row value">
            <input class="val-ident" type="text" aria-label="value" list=${datalist} placeholder="value" .value=${live(item.ident)}
              @change=${(e: Event) => edit((l) => { l.items[i].ident = (e.target as HTMLInputElement).value.trim(); })} />
            <input class="val-desc" type="text" aria-label="description" placeholder="description" .value=${live((item.desc ?? "").replace(/\s*\n\s*/g, " "))}
              @change=${(e: Event) => edit((l) => { l.items[i].desc = (e.target as HTMLInputElement).value.trim() || undefined; })} />
            <button class="icon danger" aria-label="Remove value" @click=${() => edit((l) => l.items.splice(i, 1))}>${TRASH}</button>
          </div>`)}
      </div>`;
  }

  /** How a new value list combines with what TEI has: replace its list, or add one. */
  private newListMode(r: Row): string | undefined {
    if (!r.tei && !r.parent) return undefined;
    return r.tei?.values || r.parent?.valList ? "replace" : "add";
  }

  /** This ODD's attDef for the row, made when there is none yet. */
  private ensureDef(spec: ElementSpec, r: Row): AttDef {
    if (r.def) {
      if (r.def.mode === "delete") r.def.mode = r.tei || r.parent ? "change" : "add";
      return r.def;
    }
    const def: AttDef = r.parent
      ? { ...structuredClone(r.parent), mode: r.tei ? "change" : r.parent.mode }
      : { ident: r.ident, mode: r.tei ? "change" : "add" };
    (spec.attributes ??= []).push(def);
    r.def = def;
    return def;
  }

  private deleteAttribute(spec: ElementSpec, r: Row) {
    const defs = (spec.attributes ??= []);
    const at = r.def ? defs.indexOf(r.def) : -1;
    if (!r.tei && !r.parent) {
      if (at >= 0) defs.splice(at, 1);
    } else {
      const del: AttDef = { ident: r.ident, mode: "delete" };
      if (at >= 0) defs[at] = del;
      else defs.push(del);
    }
    this.changed();
  }

  private restore(spec: ElementSpec, r: Row) {
    const defs = spec.attributes ?? [];
    const at = r.def ? defs.indexOf(r.def) : -1;
    if (at >= 0) defs.splice(at, 1);
    this.changed();
  }

  private addAttribute(spec: ElementSpec) {
    (spec.attributes ??= []).push({ ident: "", mode: spec.mode === "add" ? undefined : "add" });
    this.changed();
  }

  /** content, classes, constraintSpec and the rest: shown, not edited. */
  /**
   * Classes and content model, read-only: the ODD's own where it has them, else
   * TEI's. A <classes> with mode="change" or "add" adds to TEI's and may delete.
   */
  private structure(spec: ElementSpec): TemplateResult | typeof nothing {
    const tei = this.index?.elements[spec.ident];
    const keptAt = (name: string) => spec.kept?.findIndex((c) => c.name === name) ?? -1;
    const ci = keptAt("classes"), ki = keptAt("content");
    if (!tei && ci < 0 && ki < 0) return nothing;
    const own = ci >= 0 ? memberships(spec.kept![ci].xml) : undefined;
    const merge = own && /^<classes\b[^>]*\bmode="(change|add)"/.test(spec.kept![ci].xml);
    const base = own && !merge ? [] : [...(tei?.models ?? []), ...(tei?.classes ?? [])];
    const chips: { key: string; state: "" | "added" | "deleted" }[] = base.map((key) => ({ key, state: "" }));
    for (const m of own ?? []) {
      const at = chips.findIndex((c) => c.key === m.key);
      if (m.delete) { if (at >= 0) chips[at].state = "deleted"; continue; }
      if (at < 0) chips.push({ key: m.key, state: merge ? "added" : "" });
    }
    const content = ki >= 0 ? innerOf(spec.kept![ki].xml) : tei?.content;
    const from = (mine: boolean, n: number) => mine
      ? html`<span class="from-odd">this ODD</span>${this.onReveal
          ? html`<button class="btn small go-source" title="Edit it in the XML source" @click=${() => this.onReveal?.(n)}>Edit</button>`
          : nothing}`
      : html`<span class="from-tei">TEI</span>`;
    const row = (label: string, list: typeof chips) => html`
      <div class="struct-label">${label}</div>
      <div class="struct-chips">
        ${list.length
          ? list.map((c) => html`<code class="class-chip ${c.state}" title=${c.state ? `${c.state} by this ODD` : ""}>${c.key}</code>`)
          : html`<span class="hint">none</span>`}
      </div>`;
    return html`
      <div class="section structure">
        <div class="section-head"><strong>Classes and content</strong>
          <span>read-only here${ci < 0 || ki < 0 ? "; what the ODD doesn't set comes from TEI" : ""}</span></div>
        <div class="struct-grid">
          ${row("Model classes", chips.filter((c) => !c.key.startsWith("att.")))}
          <div class="struct-src">${from(ci >= 0, ci)}</div>
          ${row("Attribute classes", chips.filter((c) => c.key.startsWith("att.")))}
          <div class="struct-label">Content</div>
          <pre class="xml-view">${content ?? "(none: the element is empty)"}</pre>
          <div class="struct-src">${from(ki >= 0, ki)}</div>
        </div>
      </div>`;
  }

  private keptParts(spec: ElementSpec): TemplateResult | typeof nothing {
    // classes and content show under "Classes and content"
    const others = (spec.kept ?? []).map((c, n) => ({ c, n })).filter(({ c }) => c.name !== "classes" && c.name !== "content");
    if (!others.length) return nothing;
    return html`
      <div class="section kept">
        <div class="section-head"><strong>Also in this elementSpec</strong> <span>not edited here, kept as written</span></div>
        ${others.map(({ c, n }) => html`
          <details>
            <summary><code>${c.name}</code>${this.onReveal
              ? html`<button class="btn small go-source" title="Edit it in the XML source"
                  @click=${(e: Event) => { e.preventDefault(); this.onReveal?.(n); }}>Edit</button>`
              : nothing}</summary>
            <pre class="xml-view">${c.xml}</pre>
          </details>`)}
      </div>`;
  }
}

/** TEI's description, shown in an empty description field: it applies until the ODD has its own. */
function teiPlaceholder(desc?: string): string {
  return desc ? `TEI: ${desc}` : "";
}

/** The memberOf entries of a <classes>, as written. */
function memberships(xml: string): { key: string; delete: boolean }[] {
  return [...xml.matchAll(/<memberOf\b[^>]*>/g)].flatMap((m) => {
    const key = /\bkey="([^"]+)"/.exec(m[0])?.[1];
    return key ? [{ key, delete: /\bmode="delete"/.test(m[0]) }] : [];
  });
}

/** The inside of an element's XML, its common indentation removed. */
function innerOf(xml: string): string {
  const inner = xml.replace(/^<[^>]*>/, "").replace(/<\/[^>]*>\s*$/, "").replace(/^\s*\n/, "").replace(/\s+$/, "");
  const lines = inner.split("\n");
  const cut = Math.min(...lines.filter((l) => l.trim()).map((l) => /^\s*/.exec(l)![0].length));
  return lines.map((l) => l.slice(Number.isFinite(cut) ? cut : 0)).join("\n").trim();
}

/** The classes an elementSpec names in its own (kept as written) <classes>. */
function classesOf(spec: ElementSpec): string[] {
  const xml = spec.kept?.find((c) => c.name === "classes")?.xml ?? "";
  return [...xml.matchAll(/<memberOf\b[^>]*\bkey="([^"]+)"/g)].map((m) => m[1]);
}

customElements.define("oddity-schema-panel", SchemaPanel);
