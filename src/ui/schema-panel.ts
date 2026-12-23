import { LitElement, html, nothing, type TemplateResult } from "lit";
import { live } from "lit/directives/live.js";
import { USAGES, VALLIST_TYPES, type AttDef, type ClassesEdit, type ElementSpec, type ValList } from "../model/oddTypes.ts";
import { validateXmlFragment } from "../model/templateValidation.ts";
import { attributesOf, type ClassDeletions, type ElementAttribute, type TeiIndex } from "../schema/teiIndex.ts";
import { ADD, EDIT, RESTORE, SOURCE, TRASH } from "./icons.ts";
import "./codemirror.ts";
import { descText } from "./dom.ts";

/** One attribute as the table lists it: what TEI, the parent ODD and this ODD say. */
interface Row {
  ident: string;
  tei?: ElementAttribute;
  /** The parent ODD's attDef, when this ODD has none. */
  parent?: AttDef;
  def?: AttDef;
}

/** Content models to start a new element from, one click each. */
const CONTENT_PRESETS: { label: string; xml: string; tip: string }[] = [
  { label: "Phrase-level", xml: '<macroRef key="macro.phraseSeq"/>',
    tip: "Text with inline elements (hi, name, date, ref, note, pb…), no lists or other blocks. Like title or persName. TEI's most common content model." },
  { label: "Paragraph", xml: '<macroRef key="macro.paraContent"/>',
    tip: "Phrase-level content plus lists, quotations, labels and verse lines. Like p." },
  { label: "Text only", xml: "<textNode/>", tip: "Plain text, no elements inside." },
  { label: "Empty", xml: "<empty/>", tip: "No content at all; the element carries only attributes. Like pb or lb." },
];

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
    onRevealAttribute: { attribute: false },
    classDeletionSource: { attribute: false },
    onModule: { attribute: false },
    onDelete: { attribute: false },
    modules: { attribute: false },
    deletions: { attribute: false },
    namespaces: { attribute: false },
  };
  declare spec: ElementSpec;
  declare index?: TeiIndex;
  /** The same element's spec in the parent ODD. */
  declare parentSpec?: ElementSpec;
  declare parentName?: string;
  /** Show the nth of the parts kept as written in the XML source; none when the host can't. */
  declare onReveal?: (n?: number | string) => void;
  /** Show the nth attDef of the elementSpec in the source. */
  declare onRevealAttribute?: (n: number) => void;
  /** Where this ODD deletes `att` from the class `cls`: an action showing it in the source, or none when a parent ODD does. */
  declare classDeletionSource?: (cls: string, att: string) => (() => void) | undefined;
  /** Show a TEI module, from the pill naming the element's. */
  declare onModule?: (module: string) => void;
  /** Remove the whole elementSpec; none while the element has none yet. */
  declare onDelete?: () => void;
  /** The TEI modules the ODD's schema uses: attribute classes of others don't apply. */
  declare modules?: Set<string>;
  /** What the ODD, or one it builds on, deletes from attribute classes. */
  declare deletions?: ClassDeletions;
  /** Namespaces the ODD's added elements already use, most used first: offered for a new one. */
  declare namespaces?: string[];

  /** Rows shown open, by ident. */
  private open = new Set<string>();
  /** Parts the user chose to customize that the ODD doesn't customize yet. */
  private customizing = new Set<"classes" | "content">();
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
    if (spec !== this.shownSpec && spec.ident !== this.shownSpec?.ident) { this.open.clear(); this.customizing.clear(); }
    this.shownSpec = spec;
    const tei = this.index?.elements[spec.ident];
    return html`
      <div class="spec-head">
        <span class="schema-ident">${spec.ident || "(no ident)"}</span>
        ${spec.mode ? html`<span class="mode-badge ${spec.mode}">${spec.mode}</span>` : nothing}
        ${tei
          ? html`<button class="module-pill" data-tip="TEI module ${tei.module}: show its elements" ?disabled=${!this.onModule}
              @click=${() => this.onModule?.(tei.module)}>${tei.module}</button>`
          : nothing}
        <span class="spacer"></span>
        ${this.onReveal
          ? html`<button class="icon" aria-label="Show in source" data-tip-title="Show in source" data-tip="Show this elementSpec in the XML source" data-tip-place="left bottom"
              @click=${() => this.onReveal?.()}>${SOURCE}</button>`
          : nothing}
        ${this.onDelete
          ? html`<button class="icon danger" aria-label="Delete elementSpec"
              data-tip=${spec.models.length ? "Delete this elementSpec, its processing models included" : "Delete this elementSpec"}
              data-tip-place="bottom left"
              @click=${() => this.onDelete?.()}>${TRASH}</button>`
          : nothing}
      </div>
      ${!tei && this.index && spec.mode !== "add"
        ? html`<div class="note">TEI ${this.index.release} has no element <code>${spec.ident}</code>. An ODD defining a new element gives it mode="add".</div>`
        : nothing}
      ${spec.mode === "delete"
        ? html`<div class="note">This elementSpec removes the element from the schema.</div>`
        : html`${this.nsField(spec)}${this.descField(spec)}${this.structure(spec)}${this.attributeTable(spec)}`}
      ${this.keptParts(spec)}
    `;
  }

  /** The namespace of an element TEI doesn't have; TEI's own elements stay in TEI's. */
  private nsField(spec: ElementSpec): TemplateResult | typeof nothing {
    if (!this.index || this.index.elements[spec.ident]) return nothing;
    return html`
      <div class="field spec-ns">
        <span>Namespace</span>
        <input type="text" class="mono" list="spec-ns-list" placeholder="TEI namespace" .value=${live(spec.ns ?? "")}
          @change=${(e: Event) => { spec.ns = (e.target as HTMLInputElement).value.trim() || undefined; this.changed(); }} />
        <datalist id="spec-ns-list">${(this.namespaces ?? []).map((n) => html`<option value=${n}></option>`)}</datalist>
        ${spec.ns ? nothing : html`<div class="hint">If empty, the element will be in the TEI namespace; best practice is to use your own namespace.</div>`}
      </div>`;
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
    const rows: Row[] = (this.index ? attributesOf(this.index, spec.ident, this.classes(spec).own ? this.classes(spec).chips.filter((c) => c.state !== "deleted" && c.key.startsWith("att.")).map((c) => c.key) : undefined, this.modules, this.deletions) : []).map((tei) => ({ ident: tei.ident, tei }));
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
    // what the ODDs change first, then TEI's order; what a class deletion or a missing module takes away last
    const touched = (r: Row) => (r.def || r.parent ? 0 : r.tei?.missingModule ? 3 : r.tei?.deletedIn ? 2 : 1);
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
    const inherited = rows.filter((r) => !r.def && !r.parent);
    const missing = inherited.filter((r) => r.tei?.missingModule).length;
    const deleted = inherited.filter((r) => r.tei?.deletedIn && !r.tei.missingModule).length;
    return html`
      <div class="section-head schema-atts-head">
        <strong>Attributes</strong>
        <span class="att-count">${rows.length - missing - deleted}${changed ? html`, ${changed} customized` : nothing}${deleted
          ? html`, ${deleted} deleted from their classes`
          : nothing}${missing
          ? html`, ${missing} more if their modules were used`
          : nothing}</span>
        <button class="icon" aria-label="Add attribute" data-tip-title="Add attribute" data-tip="Add an attribute" @click=${() => this.addAttribute(spec)}>${ADD}</button>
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
    // the description as a tooltip, readable while the attribute is closed: the ODD's, else TEI's
    const desc = descText(r.def?.desc ?? r.parent?.desc) || descText(r.tei?.desc);
    const missing = r.tei?.missingModule && !r.def && !r.parent ? r.tei.missingModule : undefined;
    if (missing) {
      const why = `TEI leaves ${r.tei!.from} out while the ODD doesn't use module ${missing}`;
      return html`
        <div class="att unavailable" data-tip-place="left top" data-tip-title=${desc ? why : nothing} data-tip=${desc || why}>
          <div class="att-head">
            <span class="twisty"></span>
            <span class="att-name">@${r.ident}</span>
            <span class="att-from">${r.tei!.from}</span>
            <span class="att-values">${this.valuesSummary(r)}</span>
            <button class="module-pill" ?disabled=${!this.onModule} @click=${() => this.onModule?.(missing)}>${missing}</button>
            <span class="att-missing">not used</span>
          </div>
        </div>`;
    }
    const deletedIn = !r.def && !r.parent ? r.tei?.deletedIn : undefined;
    if (deletedIn) {
      const why = `Deleted from the class ${deletedIn} by a classSpec, so for all its members. To bring it back for this element only, add an attribute named ${r.ident}.`;
      const reveal = this.classDeletionSource?.(deletedIn, r.ident);
      return html`
        <div class="att deleted unavailable" data-tip-place="left top" data-tip-title=${desc ? why : nothing} data-tip=${desc || why}>
          <div class="att-head">
            <span class="twisty"></span>
            <span class="att-name">@${r.ident}</span>
            <span class="att-from">${r.tei!.from}</span>
            <span class="att-state deleted">deleted in ${deletedIn}</span>
            <span class="att-values">${this.valuesSummary(r)}</span>
            ${reveal
              ? html`<button class="icon reveal-class" aria-label="Show in source" data-tip-title="Show in source" data-tip="Show the classSpec deletion in the XML source"
                  @click=${reveal}>${SOURCE}</button>`
              : nothing}
          </div>
        </div>`;
    }
    return html`
      <div class="att ${state} ${isOpen ? "open" : ""}">
        <div class="att-head">
          <!-- the description tooltip covers the label only, not the controls after it -->
          <div class="att-label" data-tip-place="left top" data-tip-title=${desc ? `@${r.def?.ident || r.ident.replace(/^\0.*/, "(new)")}` : nothing} data-tip=${desc || nothing}>
            <button class="twisty" aria-label=${isOpen ? "Close" : "Open"} @click=${toggle}>${isOpen ? "▾" : "▸"}</button>
            <button class="att-name" @click=${toggle}>@${r.def?.ident || r.ident.replace(/^\0.*/, "(new)")}</button>
            <span class="att-from">${r.tei?.from ?? (r.tei ? "own" : "")}</span>
            <span class="att-state ${state}">${state === "inherited" ? `from ${this.parentName ?? "parent"}` : state === "unchanged" ? "" : state}</span>
            <span class="att-values">${this.valuesSummary(r)}</span>
            ${this.onRevealAttribute && r.def?.range
              ? html`<button class="icon" aria-label="Show in source" data-tip-title="Show in source" data-tip="Show this attDef in the XML source"
                  @click=${() => this.onRevealAttribute?.(spec.attributes!.indexOf(r.def!))}>${SOURCE}</button>`
              : nothing}
          </div>
          <select aria-label="usage" ?disabled=${state === "deleted"} @change=${(e: Event) => {
            const def = this.ensureDef(spec, r);
            def.usage = (e.target as HTMLSelectElement).value || undefined;
            this.changed();
          }}>
            ${USAGES.map(([v, label]) => html`<option value=${v} ?selected=${usage === v}>${label}</option>`)}
          </select>
          ${state === "deleted" || state === "changed" || (state === "added" && (r.tei || r.parent))
            ? html`<button class="btn small" data-tip="Undo this ODD's change" @click=${() => this.restore(spec, r)}>Restore</button>`
            : nothing}
          ${state !== "deleted"
            ? html`<button class="icon danger" aria-label="Delete attribute" data-tip-title="Delete attribute" data-tip=${state === "added" ? "Remove" : "Delete from the schema"}
                data-tip-place="right bottom"
                @click=${() => this.deleteAttribute(spec, r)}>${TRASH}</button>`
            : nothing}
        </div>
        ${isOpen ? this.attBody(spec, r, state) : nothing}
      </div>`;
  }

  /** The values in short: the list's kind, then its first values, coloured like values in the processing view. */
  private valuesSummary(r: Row): TemplateResult | string {
    const list = r.def?.valList ?? r.parent?.valList;
    const tv = r.tei?.values;
    const [kind, values] = list
      ? [`${list.type ?? "open"} list${list.mode && list.mode !== "replace" ? ` (${list.mode})` : ""}`, list.items.map((i) => i.ident)]
      : tv ? [`${tv.type} list`, tv.items.map(([i]) => i)] : [undefined, []];
    if (kind === undefined) return r.tei?.type ?? "";
    return html`${kind}: ${values.slice(0, 4).map((v, i) => html`${i ? ", " : ""}<span class="att-value">${v}</span>`)}${values.length > 4 ? ", …" : ""}`;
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
                    this.takeTeiDefinition(spec, def);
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
            ? html`<select aria-label="value list mode" data-tip="How the list combines with TEI's" @change=${(e: Event) =>
                edit((l) => { l.mode = (e.target as HTMLSelectElement).value || undefined; })}>
                ${["replace", "add", "change"].map((m) => html`<option value=${m} ?selected=${(list.mode ?? "add") === m}>${m}</option>`)}
              </select>`
            : nothing}
          ${list ? html`<button class="icon" aria-label="Add value" @click=${() => edit((l) => l.items.push({ ident: "" }))}>${ADD}</button>` : nothing}
          ${tei && (!list || list.items.length === 0)
            ? html`<button class="btn small" data-tip="Start from the values TEI suggests" @click=${() =>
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
      ? { ...structuredClone(r.parent), mode: r.tei ? "change" : r.parent.mode, range: undefined }
      : { ident: r.ident, mode: r.tei ? "change" : "add" };
    (spec.attributes ??= []).push(def);
    r.def = def;
    return def;
  }

  /**
   * A new attribute named like one a classSpec deletes brings it back for this
   * element: it starts from TEI's definition, which the class no longer gives.
   */
  private takeTeiDefinition(spec: ElementSpec, def: AttDef) {
    const tei = this.rows(spec).find((r) => r.ident === def.ident && r.def === def)?.tei;
    if (!tei?.deletedIn || def.children?.length || def.valList) return;
    if (tei.type) {
      const list = tei.type.endsWith("+");
      const name = tei.type.replace(/\+$/, "");
      const ref = name.startsWith("teidata.") ? `key="${name}"` : `name="${name}"`;
      def.children = [{ name: "datatype", xml: `<datatype${list ? ' maxOccurs="unbounded"' : ""}><dataRef ${ref}/></datatype>` }];
    }
    if (tei.values) def.valList = { type: tei.values.type, items: tei.values.items.map(([ident, desc]) => (desc ? { ident, desc } : { ident })) };
    if (tei.usage && tei.usage !== "opt" && !def.usage) def.usage = tei.usage;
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
   * The element's classes: TEI's, with what the ODD (or a pending edit) adds and
   * deletes. A <classes> with mode="change" or "add" adds to TEI's, any other replaces them.
   */
  private classes(spec: ElementSpec): { chips: Chip[]; own: boolean; tei: string[] } {
    const t = this.index?.elements[spec.ident];
    const tei = t ? [...(t.models ?? []), ...(t.classes ?? [])] : [];
    let own: { members: { key: string; delete?: boolean }[]; merge: boolean } | undefined;
    if (spec.classesEdit !== undefined) {
      if (spec.classesEdit) own = { members: spec.classesEdit.members, merge: spec.classesEdit.mode === "change" };
    } else {
      const kept = spec.kept?.find((c) => c.name === "classes");
      if (kept) own = { members: memberships(kept.xml), merge: /^<classes\b[^>]*\bmode="(change|add)"/.test(kept.xml) };
    }
    const chips: Chip[] = (own && !own.merge ? [] : tei).map((key) => ({ key, state: "" }));
    for (const m of own?.members ?? []) {
      const at = chips.findIndex((c) => c.key === m.key);
      if (m.delete) { if (at >= 0) chips[at].state = "deleted"; continue; }
      if (at < 0) chips.push({ key: m.key, state: t ? "added" : "" });
    }
    // replacing TEI's classes: what it leaves out shows as deleted
    if (own && !own.merge && t) for (const key of tei) if (!chips.some((c) => c.key === key)) chips.push({ key, state: "deleted" });
    return { chips, own: !!own, tei };
  }

  /** Write the classes `wanted`: for a TEI element only what differs from TEI's. */
  private setClasses(spec: ElementSpec, wanted: string[]) {
    const { tei } = this.classes(spec);
    let edit: ClassesEdit | null;
    if (this.index?.elements[spec.ident]) {
      const members = [
        ...wanted.filter((k) => !tei.includes(k)).map((key) => ({ key })),
        ...tei.filter((k) => !wanted.includes(k)).map((key) => ({ key, delete: true })),
      ];
      edit = members.length ? { mode: "change", members } : null;
    } else {
      edit = wanted.length ? { members: wanted.map((key) => ({ key })) } : null;
    }
    spec.classesEdit = edit;
    this.changed();
  }

  private ownContent(spec: ElementSpec): string | undefined {
    if (spec.contentEdit !== undefined) return spec.contentEdit ?? undefined;
    const kept = spec.kept?.find((c) => c.name === "content");
    return kept ? innerOf(kept.xml) : undefined;
  }

  /** Classes and content model: TEI's until customized, then the ODD's, editable. */
  private structure(spec: ElementSpec): TemplateResult | typeof nothing {
    const tei = this.index?.elements[spec.ident];
    if (!this.index) return nothing;
    const { chips, own } = this.classes(spec);
    const ownContent = this.ownContent(spec);
    const editClasses = own || !tei || this.customizing.has("classes");
    const editContent = ownContent !== undefined || !tei || this.customizing.has("content");
    const live = chips.filter((c) => c.state !== "deleted").map((c) => c.key);
    const content = ownContent ?? tei?.content ?? "";
    const contentError = editContent ? validateXmlFragment(content) : undefined;
    const source = (part: "classes" | "content", mine: boolean, editing: boolean) => html`
      ${mine ? html`<span class="from-odd">this ODD</span>` : tei ? html`<span class="from-tei" data-tip="Not customized: TEI's definition applies">inherited</span>` : nothing}
      ${mine && this.onReveal && spec[part === "classes" ? "classesEdit" : "contentEdit"] === undefined
        ? html`<button class="icon" aria-label="Show in source" data-tip-title="Show in source" data-tip="Show the ODD's ${part} in the XML source" @click=${() => this.onReveal?.(part)}>${SOURCE}</button>`
        : nothing}
      ${!tei
        ? nothing
        : mine
          ? html`<button class="icon" aria-label="Restore TEI's" data-tip-title="Restore TEI's" data-tip="Restore TEI's ${part === "classes" ? "classes" : "content model"}: remove the ODD's" @click=${() => {
              if (part === "classes") spec.classesEdit = null;
              else spec.contentEdit = null;
              this.customizing.delete(part);
              this.changed();
            }}>${RESTORE}</button>`
          : editing
            ? html`<button class="btn small" @click=${() => { this.customizing.delete(part); this.requestUpdate(); }}>Cancel</button>`
            : html`<button class="icon" aria-label="Customize" data-tip-title="Customize" data-tip="Customize TEI's ${part === "classes" ? "classes" : "content model"}" @click=${() => { this.customizing.add(part); this.requestUpdate(); }}>${EDIT}</button>`}`;
    const row = (label: string, list: Chip[]) => html`
      <div class="struct-label">${label}</div>
      <div class="struct-chips">
        ${list.length
          ? list.map((c) => html`<code class="class-chip ${c.state}" data-tip=${c.state && tei ? `${c.state} by this ODD` : ""}>${c.key}${editClasses
              ? c.state === "deleted"
                ? html`<button aria-label="Bring back ${c.key}" data-tip="Bring it back"
                    @click=${() => this.setClasses(spec, [...live, c.key])}>↺</button>`
                : html`<button aria-label="Remove ${c.key}" data-tip="Remove"
                    @click=${() => this.setClasses(spec, live.filter((k) => k !== c.key))}>×</button>`
              : nothing}</code>`)
          : html`<span class="hint">none</span>`}
      </div>`;
    // one field per kind, each offering only its own classes
    const addField = (kind: "models" | "atts") => {
      const descs: Record<string, { desc?: string }> = (kind === "models" ? this.index!.models : this.index!.classes) ?? {};
      const all = Object.keys(descs).filter((k) => !live.includes(k)).sort();
      const add = (e: Event) => {
        const input = e.target as HTMLInputElement, key = input.value.trim();
        if (!key || !all.includes(key)) return;
        input.value = "";
        this.setClasses(spec, [...live, key]);
      };
      const id = `struct-${kind}-list`;
      return html`<div class="struct-add">
        <input class="odd-filter mono" list=${id} placeholder=${kind === "models" ? "Add model class…" : "Add attribute class…"}
          @change=${add} @keydown=${(e: KeyboardEvent) => { if (e.key === "Enter") { e.preventDefault(); add(e); } }} />
        <datalist id=${id}>${all.map((k) => html`<option value=${k}>${descs[k]?.desc ?? ""}</option>`)}</datalist>
      </div>`;
    };
    return html`
      <div class="section structure">
        <div class="section-head"><strong>Classes and content</strong></div>
        <div class="struct-grid">
          ${row("Model classes", chips.filter((c) => !c.key.startsWith("att.")))}
          <div class="struct-src">${source("classes", own, editClasses)}</div>
          ${editClasses ? addField("models") : nothing}
          ${row("Attribute classes", chips.filter((c) => c.key.startsWith("att.")))}
          ${editClasses ? addField("atts") : nothing}
          <div class="struct-label">Content</div>
          ${editContent
            ? html`<div class="struct-content ${contentError ? "invalid" : ""}">
                <oddity-cm-field language="xml" .value=${content}
                  @cm-change=${(e: CustomEvent<string>) => {
                    const v = e.detail;
                    // TEI's content model typed back in, while the ODD has none: nothing to write
                    spec.contentEdit = v.trim() ? v : null;
                    if (spec.kept?.every((c) => c.name !== "content") && tei && v.trim() === (tei.content ?? "").trim()) spec.contentEdit = undefined;
                    this.changed();
                  }}></oddity-cm-field>
                ${contentError ? html`<div class="field-error" role="alert">${contentError}</div>` : nothing}
                ${!tei
                  ? html`<div class="content-presets">${CONTENT_PRESETS.map((p) => html`<button class="btn small" data-tip-title=${p.xml} data-tip=${p.tip}
                      @click=${() => { spec.contentEdit = p.xml; this.changed(); }}>${p.label}</button>`)}</div>`
                  : nothing}
              </div>`
            : html`<pre class="xml-view">${content || "(none: the element is empty)"}</pre>`}
          <div class="struct-src">${source("content", ownContent !== undefined, editContent)}</div>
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
              ? html`<button class="icon" aria-label="Show in source" data-tip-title="Show in source" data-tip="Edit it in the XML source"
                  @click=${(e: Event) => { e.preventDefault(); this.onReveal?.(n); }}>${SOURCE}</button>`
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

interface Chip { key: string; state: "" | "added" | "deleted" }

customElements.define("oddity-schema-panel", SchemaPanel);
