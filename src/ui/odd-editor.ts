import { LitElement, html, nothing, type TemplateResult } from "lit";
import { live } from "lit/directives/live.js";
import type { ClassSpec, OddModel, ElementSpec, ModelNode, ModuleRef } from "../model/oddTypes.ts";
import { parseOdd } from "../model/oddModel.ts";
import { addNewElement, addedNamespaces, addSchemaSpec, addSpec, deleteSpec, pasteSpec, updateSpec, withoutRules, type EditResult } from "../model/edit.ts";
import { setModuleRef, chosen, type ModuleChoice } from "../model/schemaEdit.ts";
import { classDeletions, elementsOf, loadTeiIndex, type TeiIndex } from "../schema/teiIndex.ts";
import { normalizeXPathFields } from "../model/xpathUtils.ts";
import { setMetaField, metaTargets, type MetaField, type MetaTargets } from "../model/metaEdit.ts";
import { hasElementSpecClip, onClipChange, pasteElementSpec } from "./clipboard.ts";
import { ModelOpenState, modelPathKey } from "./model-open-state.ts";
import { validateElementSpecXml } from "../model/templateValidation.ts";
import { ADD, EDIT, PASTE } from "./icons.ts";
import { setXPathChecker, type XPathChecker } from "./hooks.ts";
import { installSuggestions } from "./suggestions.ts";
import { installTooltips } from "./tooltip.ts";
import "./elementspec-panel.ts";
import "./meta-panel.ts";
import "./module-panel.ts";
import "./schema-panel.ts";

/** Reads and writes the ODD text shown in the editor. */
export interface OddHost {
  read(): string;
  write(text: string): void;
  /** Text of the ODD named in schemaSpec/@source, if it can be found. */
  parent(source: string): string | undefined;
  /** Switch the editor to the XML source. */
  showSource(): void;
  /**
   * Show a part of the ODD in the XML source: the schema view offers this for the
   * parts of an elementSpec it doesn't edit (content, constraintSpec, …) when the
   * host has it. Offsets are into the text read() returns.
   */
  revealSource?(range: { start: number; end: number }): void;
  /**
   * Check a predicate or parameter value once the user leaves its field: null when
   * fine, else an error or warning to show below the field. May answer with a Promise.
   */
  checkXPath?: XPathChecker;
  /**
   * What TEI defines (modules, elements, attributes), for the schema view. Without
   * it, the editor loads tei-index.json from beside its script.
   */
  teiIndex?(): Promise<TeiIndex>;
}

/** Processing models, or schema customization. */
export type OddView = "processing" | "schema";

const TEI_NS = "http://www.tei-c.org/ns/1.0";

/**
 * The visual ODD editor: a list of elementSpecs on the left and the selected
 * one's model cards on the right. Field edits are debounced and spliced into
 * the ODD text; structural changes (add, paste, delete) are written at once.
 * Adapted from ODDity's webview, with the extension host replaced by OddHost.
 * Renders to light DOM: load style.css (or the bundle that includes it).
 */
export class OddEditor extends LitElement {
  static properties = {
    model: { attribute: false, state: true },
    selected: { attribute: false, state: true },
    channel: { attribute: false },
    view: { reflect: true },
  };
  declare model?: OddModel;
  /** Which side of the ODD the form shows. */
  declare view: OddView;
  declare selected: number;
  /** Output mode of the preview, to mark the rules that fire for it. */
  declare channel: string;

  host?: OddHost;
  private newIdent = "";
  /** The name of a new element while the dialog asking about it is open. */
  private addError = "";
  private filter = "";
  /** In the processing view, also list the elementSpecs that have no processing rules. */
  private showAll = false;
  private parentText?: string;
  private saveTimer?: number;
  private unsubClip?: () => void;
  private removeTooltips?: () => void;
  private removeSuggestions?: () => void;
  private readonly modelOpenState = new ModelOpenState();
  private index?: TeiIndex;
  private indexError?: string;
  /** The module shown in the schema view, instead of an elementSpec. */
  private selectedModule?: string;
  /** An element shown in the schema view that has no elementSpec yet: one is made on its first edit. */
  private previewSpec?: ElementSpec;
  private parentModel?: { text: string; model: OddModel };
  /** True while the main pane shows the ODD's own metadata instead of a spec. */
  private showMeta = false;
  /** Meta fields edited since the last save, written through setMetaField. */
  private dirtyMeta = new Set<MetaField>();
  private metaTargets?: MetaTargets;
  /** The namespace the ODD inherits when it has none of its own, and from where. */
  private inheritedNs?: { ns?: string; from?: string };

  constructor() {
    super();
    this.selected = -1;
    this.channel = "";
    this.view = "processing";
  }

  protected willUpdate(changed: Map<string, unknown>) {
    if (changed.has("view") && this.view === "schema") this.loadIndex();
  }

  private loadIndex() {
    if (this.index || !this.host || (this.model && !this.isTei(this.model))) return;
    loadTeiIndex(this.host.teiIndex?.bind(this.host)).then(
      (index) => { this.index = index; this.indexError = undefined; this.requestUpdate(); },
      (e: Error) => { this.indexError = e.message; this.requestUpdate(); },
    );
  }

  /** Switch between processing models and schema customization. */
  setView(view: OddView) {
    if (view === this.view) return;
    this.flush();
    this.view = view;
    this.dispatchEvent(new CustomEvent("odd-view", { detail: view, bubbles: true, composed: true }));
  }

  createRenderRoot() {
    return this;
  }

  connectedCallback() {
    super.connectedCallback();
    this.modelOpenState.onChange = () => this.requestUpdate();
    this.addEventListener("odd-change", this.scheduleSave);
    this.addEventListener("odd-moved", this.onMoved);
    this.addEventListener("spec-ident-change", this.onIdentChange);
    this.addEventListener("odd-meta-change", this.onMetaChange);
    this.unsubClip = onClipChange(() => this.requestUpdate());
    this.removeSuggestions = installSuggestions(this);
    // Inside <oddity-odd-editor>, that element shows the tooltips for both.
    if (!this.closest("oddity-odd-editor")) this.removeTooltips = installTooltips(this);
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this.flush();
    this.unsubClip?.();
    this.removeTooltips?.();
    this.removeSuggestions?.();
  }

  /** Show a (possibly different) ODD; keeps the selection when it is the same file. */
  open(host: OddHost, fresh: boolean): void {
    this.flush();
    this.host = host;
    setXPathChecker(host.checkXPath?.bind(host));
    if (fresh) {
      this.selected = -1;
      this.filter = "";
      this.addError = "";
      this.selectedModule = undefined;
      this.previewSpec = undefined;
      this.showMeta = false;
      this.dirtyMeta.clear();
      this.modelOpenState.clear();
    }
    this.reload();
    // the processing view needs it too, to suggest the elements of the schema
    this.loadIndex();
  }

  /** Re-read the ODD, e.g. after it changed outside the form. */
  reload(selectIdent?: string): void {
    if (!this.host || this.saveTimer !== undefined) return;
    const text = this.host.read();
    this.model = parseOdd(text);
    this.model.xmlError ??= wellFormednessError(text);
    const source = this.model.meta.source;
    this.parentText = source ? this.host.parent(source) : undefined;
    this.metaTargets = this.model.xmlError ? undefined : metaTargets(text);
    this.inheritedNs =
      this.model.meta.ns === undefined && !this.model.xmlError ? this.inheritedNamespace(this.model) : undefined;
    const specs = this.model.elementSpecs;
    if (selectIdent) {
      const i = specs.findIndex((s) => s.ident === selectIdent);
      if (i >= 0) {
        this.selected = i;
        this.selectedModule = undefined;
        this.previewSpec = undefined;
      }
    }
    if (this.selected < 0 || this.selected >= specs.length) {
      // the processing view lists the specs with rules first: start on one of those
      const first = this.view === "processing" ? specs.findIndex((s) => s.models.length) : -1;
      this.selected = first >= 0 ? first : specs.length ? 0 : -1;
    }
    this.requestUpdate();
    if (selectIdent) this.scrollSelectedIntoView();
  }

  /**
   * Select the elementSpec `ident` and open its `n`th model (1-based, in document
   * order, not counting modelGrp and modelSequence), as opm's `tei-p3` keys number them.
   * Returns false when the ODD has no such spec.
   */
  reveal(ident: string, n?: number): boolean {
    this.flush();
    const index = this.model?.elementSpecs.findIndex((s) => s.ident === ident) ?? -1;
    if (index < 0) return false;
    this.filter = "";
    this.selected = index;
    this.showMeta = false;
    const path = n ? nthModelPath(this.model!.elementSpecs[index].models, n) : undefined;
    // a nested model shows only inside its open groups
    path?.forEach((_, i) => this.modelOpenState.setOpen(index, path.slice(0, i + 1), true));
    this.requestUpdate();
    this.scrollSelectedIntoView();
    if (path) void this.showModel(path);
    return true;
  }

  /** Bring the model card at `path` into view, opening the cards around it, and flash it. */
  private async showModel(path: number[]): Promise<void> {
    await this.updateComplete;
    // cards read the open state when they render; a nested card exists only once its group has
    for (let depth = 0; depth <= path.length; depth++) {
      const cards = [this.querySelector<LitElement>("oddity-elementspec"), ...this.querySelectorAll<LitElement>("oddity-model-card")];
      cards.forEach((c) => c?.requestUpdate());
      await Promise.all(cards.map((c) => c?.updateComplete));
    }
    const card = this.querySelector<HTMLElement>(`.model[data-model-path="${modelPathKey(path)}"]`);
    if (!card) return;
    card.scrollIntoView({ block: "start", behavior: "smooth" });
    card.classList.remove("flash");
    void card.offsetWidth;
    card.classList.add("flash");
  }

  /** Write a pending field edit now instead of waiting for the debounce. */
  flush(): void {
    if (this.saveTimer === undefined) return;
    clearTimeout(this.saveTimer);
    this.save();
  }

  private scrollSelectedIntoView(): void {
    void this.updateComplete.then(() =>
      this.querySelector(".spec-item.active")?.scrollIntoView({ block: "nearest" }));
  }

  /** A model moved between lists: both the list it left and the one it joined re-render. */
  private onMoved = () => {
    this.querySelectorAll<LitElement>("oddity-elementspec, oddity-model-card").forEach((c) => c.requestUpdate());
  };

  private onIdentChange = () => {
    // Refresh the label in the list without touching the selection
    this.requestUpdate();
  };

  /** A meta field was edited in the panel: write it with the next save. */
  private onMetaChange = (e: Event) => {
    this.dirtyMeta.add((e as CustomEvent<MetaField>).detail);
    this.scheduleSave();
  };

  /** Show the ODD's own metadata in the main pane. */
  private openMeta() {
    this.flush();
    this.showMeta = true;
    this.requestUpdate();
  }

  /** Close the metadata panel and return to the spec selected before it. */
  private closeMeta() {
    this.flush();
    this.showMeta = false;
    this.requestUpdate();
  }

  private scheduleSave = () => {
    if (this.saveTimer !== undefined) clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => this.save(), 300);
  };

  private save() {
    this.saveTimer = undefined;
    if (this.dirtyMeta.size && this.host && this.model && !this.model.xmlError) {
      // the meta panel edits model.meta in place; write the fields it touched
      const before = this.host.read();
      let after = before;
      for (const field of this.dirtyMeta) {
        after = setMetaField(after, field, this.model.meta[field]);
      }
      this.dirtyMeta.clear();
      if (after !== before) this.host.write(after);
      // re-read in any case: the panel's drafts may not match the file
      this.reload();
      if (this.showMeta) return;
    }
    if (this.previewSpec && this.view === "schema") {
      // the first edit of an element without elementSpec makes one
      const p = this.previewSpec;
      if (!this.host || this.model?.xmlError || (!p.attributes?.length && !p.desc && !p.classesEdit && !p.contentEdit)) return;
      if (validateElementSpecXml(p)) return;
      const mode = this.index?.elements[p.ident] ? "change" : "add";
      this.apply(addSchemaSpec(this.host.read(), p.ident, mode, p.attributes, p.desc,
        { classesEdit: p.classesEdit || undefined, contentEdit: p.contentEdit || undefined }));
      return;
    }
    const spec = this.model?.elementSpecs[this.selected];
    if (!this.host || !spec || this.model?.xmlError) return;
    // Invalid template or description markup stays in the form until fixed
    if (validateElementSpecXml(spec)) {
      this.requestUpdate();
      return;
    }
    normalizeXPathFields(spec);
    const before = this.host.read(), after = updateSpec(before, this.selected, stripRange(spec));
    if (after !== before) this.host.write(after);
    // Pick up the new source ranges for the next edit
    this.reload();
  }

  private apply(result: EditResult): void {
    if ("error" in result) {
      this.addError = result.error;
      this.requestUpdate();
      return;
    }
    this.addError = "";
    this.host!.write(result.text);
    this.reload(result.ident);
  }

  private addSpec() {
    this.flush();
    if (!this.newIdent.trim()) return;
    if (this.view === "schema") {
      const ident = this.newIdent.trim();
      if (this.index?.elements[ident]) {
        this.openElement(ident);
        this.newIdent = "";
        return;
      }
      if (this.model?.elementSpecs.some((s) => s.ident === ident)) {
        this.openElement(ident);
        this.newIdent = "";
        return;
      }
      // a new element: phrase-level content and att.global to start with, edited in its panel
      this.apply(addNewElement(this.host!.read(), { ident, classes: ["att.global"], content: '<macroRef key="macro.phraseSeq"/>' }));
      if (!this.addError) this.newIdent = "";
      return;
    }
    this.apply(addSpec(this.host!.read(), this.newIdent, this.parentText));
    if (!this.addError) this.newIdent = "";
  }

  private pasteSpec() {
    const spec = pasteElementSpec();
    if (!spec) return;
    this.flush();
    this.apply(pasteSpec(this.host!.read(), spec));
  }

  private deleteSpec() {
    if (this.selected < 0) return;
    this.flush();
    this.modelOpenState.removeSpec(this.selected);
    this.host!.write(deleteSpec(this.host!.read(), this.selected));
    this.reload();
  }

  render(): TemplateResult {
    const model = this.model;
    if (!model) return html``;
    if (model.xmlError) {
      return html`<div class="odd-error" role="alert">
        <span><b>The ODD is not well-formed.</b> ${model.xmlError.replace(/\.$/, "")}. Fix it in the source view to continue editing here.</span>
        <button class="btn" @click=${() => this.host?.showSource()}>Open source view</button>
      </div>`;
    }
    if (model.empty) {
      return html`<div class="odd-error">
        <span>This file has no &lt;schemaSpec&gt; to edit.</span>
        <button class="btn" @click=${() => this.host?.showSource()}>Open source view</button>
      </div>`;
    }
    const tei = this.isTei(model);
    const schema = tei && this.view === "schema";
    const options = schema
      ? Object.keys(this.index?.elements ?? {}).filter((id) => !model.elementSpecs.some((s) => s.ident === id))
      : this.host ? withoutRules(this.host.read(), this.parentText, tei ? this.schemaElements(model) : []) : [];
    const addTitle = schema
      ? "Pick a TEI element to customize, or type the name of a new one"
      : options.length ? "Pick an element without processing rules in this ODD, or type a new one" : "Element name";
    return html`
      <aside class="odd-side">
        <button class="odd-meta ${this.showMeta ? "active" : ""}" @click=${() => this.openMeta()}
          data-tip="The ODD's own metadata: title, description, base ODD, namespace, CSS file"
          data-tip-place="right top">
          <span class="odd-meta-text">
            <span class="odd-title">${model.meta.title || model.meta.ident || "ODD"}</span>
            ${model.meta.source ? html`<span class="odd-source">source: ${model.meta.source}</span>` : nothing}
          </span>
          <span class="odd-meta-edit">${EDIT}</span>
        </button>
        ${tei ? html`<div class="oddity-switch" role="tablist" aria-label="View">
          <button role="tab" aria-selected=${!schema} @click=${() => this.setView("processing")}>Processing</button>
          <button role="tab" aria-selected=${schema} @click=${() => this.setView("schema")}>Schema</button>
        </div>` : nothing}
        ${schema ? this.moduleList(model) : nothing}
        <div class="cap" data-tip="Only elementSpecs changed or added by this ODD are listed below"
          data-tip-place="top">ELEMENTSPECS${this.hiddenNote(model, schema)}</div>
        <div class="odd-add">
          <input
            type="text"
            list="odd-inheritable"
            placeholder="Add element…"
            data-tip=${addTitle}
            data-tip-place="left top"
            .value=${live(this.newIdent)}
            @input=${(e: Event) => (this.newIdent = (e.target as HTMLInputElement).value)}
            @keydown=${(e: KeyboardEvent) => {
              // the Enter would otherwise go on to submit the dialog it opens
              if (e.key === "Enter") { e.preventDefault(); this.addSpec(); }
            }}
          />
          <datalist id="odd-inheritable">${options.map((id) => html`<option value=${id}></option>`)}</datalist>
          <button class="ibtn" aria-label="Add elementSpec" @click=${() => this.addSpec()} data-tip="Add elementSpec" data-tip-place="right top">${ADD}</button>
          ${!schema && hasElementSpecClip()
            ? html`<button class="ibtn" aria-label="Paste elementSpec" @click=${() => this.pasteSpec()} data-tip="Paste elementSpec" data-tip-place="right top">${PASTE}</button>`
            : nothing}
        </div>
        ${this.addError ? html`<div class="odd-add-error">${this.addError}</div>` : nothing}
        <input
          class="odd-filter"
          type="search"
          placeholder="Filter"
          .value=${live(this.filter)}
          @input=${(e: Event) => { this.filter = (e.target as HTMLInputElement).value; this.requestUpdate(); }}
          @keydown=${(e: KeyboardEvent) => { if (e.key === "Enter") this.pickFirstMatch(); }}
        />
        <div class="spec-list">${this.specList(model)}</div>
      </aside>
      <div class="odd-main">${this.showMeta
        ? html`
          <oddity-meta-panel
            .meta=${model.meta}
            .targets=${this.metaTargets ?? ({} as MetaTargets)}
            .inheritedNs=${model.meta.ns === undefined ? this.inheritedNs?.ns : undefined}
            .parentName=${this.inheritedNs?.from}
            .onClose=${() => this.closeMeta()}
          ></oddity-meta-panel>`
        : schema ? this.schemaMain(model) : html`
        <oddity-elementspec
          .spec=${model.elementSpecs[this.selected]}
          .specIndex=${this.selected}
          .channel=${this.channel}
          .modelOpenState=${this.modelOpenState}
          .onDelete=${() => this.deleteSpec()}
        ></oddity-elementspec>`}
      </div>
    `;
  }

  /** The modules TEI has, and any others the ODD names, with how much of each it takes. */
  private moduleList(model: OddModel): TemplateResult {
    const index = this.index;
    const known = Object.keys(index?.modules ?? {});
    const { refs, from } = this.effectiveModules(model);
    const extra = refs.map((m) => m.key).filter((k): k is string => !!k && !known.includes(k));
    return html`
      <div class="cap" data-tip=${from === undefined ? nothing : from ? `This ODD lists no modules of its own, so it uses those of ${from}` : "This ODD lists no modules of its own, so it includes all of TEI"}>
        MODULES${from === undefined ? nothing : html` <span class="cap-note">${from ? `from ${from}` : "all of TEI"}</span>`}
      </div>
      <div class="module-list">
        ${!index
          ? html`<div class="module-wait">${this.indexError ?? "Loading TEI…"}</div>`
          : [...known, ...extra].map((key) => {
              const ref = refs.find((m) => m.key === key);
              const all = elementsOf(index, key);
              const n = ref ? (ref.include ? ref.include.length : all.length - (ref.except?.length ?? 0)) : 0;
              return html`
                <button class="spec-item module-item ${ref ? "used" : ""} ${key === this.selectedModule && !this.showMeta ? "active" : ""}"
                  @click=${() => this.selectModule(key)}>
                  <span class="ident">${key}</span>
                  ${ref && all.length ? html`<span class="module-n">${n}/${all.length}</span>` : ref ? html`<span class="module-n">✓</span>` : nothing}
                </button>`;
            })}
      </div>`;
  }

  private schemaMain(model: OddModel): TemplateResult {
    if (this.indexError) return html`<div class="warn">${this.indexError}</div>`;
    if (this.selectedModule) {
      if (!this.index) return html`<div class="empty-main">Loading TEI…</div>`;
      const key = this.selectedModule;
      return html`<oddity-module-panel
        .index=${this.index}
        .module=${key}
        .ref=${this.effectiveModules(model).refs.find((m) => m.key === key)}
        .inherited=${this.effectiveModules(model).from}
        .specs=${model.elementSpecs}
        .onChoice=${(choice: ModuleChoice | null) => this.setModule(key, choice)}
        .onOpen=${(ident: string) => this.openElement(ident)}
      ></oddity-module-panel>`;
    }
    const spec = this.previewSpec ?? model.elementSpecs[this.selected];
    return html`
      ${spec ? this.notInSchema(model, spec) : nothing}
      <oddity-schema-panel
        .spec=${spec}
        .onModule=${(key: string) => this.selectModule(key)}
        .onReveal=${this.host?.revealSource && !this.previewSpec ? (n?: number | string) => this.revealKept(spec!.ident, n) : undefined}
        .onRevealAttribute=${this.host?.revealSource && !this.previewSpec ? (n: number) => this.revealAttribute(spec!.ident, n) : undefined}
        .classDeletionSource=${this.host?.revealSource ? (cls: string, att: string) => this.classDeletionSource(cls, att) : undefined}
        .onDelete=${spec && !this.previewSpec ? () => this.deleteSpec() : undefined}
        .index=${this.index}
        .modules=${new Set(this.effectiveModules(model).refs.map((m) => m.key).filter((k): k is string => !!k))}
        .deletions=${classDeletions(this.classSpecChain(model))}
        .namespaces=${this.host ? addedNamespaces(this.host.read()) : []}
        .parentSpec=${spec ? this.parentSpecOf(spec.ident) : undefined}
        .parentName=${model.meta.source}
      ></oddity-schema-panel>`;
  }

  /** A note when the ODD selects modules but not the module of the element shown. */
  private notInSchema(model: OddModel, spec: ElementSpec): TemplateResult | typeof nothing {
    const module = this.index?.elements[spec.ident]?.module;
    if (!module || spec.mode === "delete") return nothing;
    const ref = this.effectiveModules(model).refs.find((m) => m.key === module);
    if (ref && chosen(ref, elementsOf(this.index!, module)).includes(spec.ident)) return nothing;
    return html`<div class="note">The ODD's moduleRefs leave out <code>${spec.ident}</code> (module <code>${module}</code>), so this customization has no effect on the schema.</div>`;
  }

  /**
   * The modules the ODD's schema is made from: its own moduleRefs; with none, those
   * of the ODD it builds on (schemaSpec/@source), and so on up; with none anywhere,
   * all of TEI, as an ODD without schema customization gets.
   */
  private effectiveModules(model: OddModel): { refs: ModuleRef[]; from?: string } {
    if (model.modules.length) return { refs: model.modules };
    let text = this.parentText, source = model.meta.source;
    for (let depth = 0; text && depth < 5; depth++) {
      const parent = this.parsed(text);
      if (parent.modules.length) return { refs: parent.modules.map(({ range, ...ref }) => (void range, ref)), from: source };
      source = parent.meta.source;
      text = source ? this.host?.parent(source) : undefined;
    }
    return { refs: Object.keys(this.index?.modules ?? {}).map((key) => ({ key })), from: "" };
  }

  /** The TEI elements in the ODD's schema; none until the index is loaded. */
  private schemaElements(model: OddModel): string[] {
    const index = this.index;
    if (!index) return [];
    return this.effectiveModules(model).refs.flatMap((ref) => ref.key ? chosen(ref, elementsOf(index, ref.key)) : []);
  }

  /** The classSpecs of the ODD, then of those it builds on, nearest first. */
  private classSpecChain(model: OddModel): ClassSpec[][] {
    const chain = [model.classSpecs];
    let text = this.parentText;
    for (let depth = 0; text && depth < 5; depth++) {
      const parent = this.parsed(text);
      chain.push(parent.classSpecs);
      text = parent.meta.source ? this.host?.parent(parent.meta.source) : undefined;
    }
    return chain;
  }

  /**
   * Whether the ODD describes TEI: the schema view edits against TEI's own specs,
   * which mean nothing for DocBook or JATS. schemaSpec/@ns decides, inherited from
   * the ODD it builds on when absent; ns="" is no namespace (JATS), not TEI.
   */
  private isTei(model: OddModel): boolean {
    let ns = model.meta.ns, text = this.parentText;
    for (let depth = 0; ns === undefined && text && depth < 5; depth++) {
      const parent = this.parsed(text);
      ns = parent.meta.ns;
      text = parent.meta.source ? this.host?.parent(parent.meta.source) : undefined;
    }
    return ns === undefined || ns === TEI_NS;
  }

  /**
   * The namespace this ODD inherits when it has none of its own, and the base
   * ODD it comes from: the first ns found up the source chain. Used for the
   * note in the meta panel, not for deciding anything.
   */
  private inheritedNamespace(model: OddModel): { ns?: string; from?: string } {
    let text = this.parentText, source = model.meta.source;
    for (let depth = 0; text && depth < 5; depth++) {
      const parent = this.parsed(text);
      if (parent.meta.ns !== undefined) return { ns: parent.meta.ns, from: source };
      source = parent.meta.source;
      text = source ? this.host?.parent(source) : undefined;
    }
    return {};
  }

  /** Parsed parent ODDs, by text. */
  private parsedCache = new Map<string, OddModel>();
  private parsed(text: string): OddModel {
    let model = this.parsedCache.get(text);
    if (!model) {
      if (this.parsedCache.size > 4) this.parsedCache.clear();
      model = parseOdd(text);
      this.parsedCache.set(text, model);
    }
    return model;
  }

  /**
   * Show the nth kept child of an elementSpec in the source, or with no n the
   * elementSpec's start tag. A pending edit is
   * written first, so the offsets are those of the text as it is then.
   */
  private revealKept(ident: string, n?: number | string) {
    this.flush();
    const spec = this.model?.elementSpecs.find((s) => s.ident === ident);
    if (n !== undefined) {
      // by position, or by name (the first child of that name)
      const range = (typeof n === "string" ? spec?.kept?.find((c) => c.name === n) : spec?.kept?.[n])?.range;
      if (range) this.host?.revealSource?.(range);
      return;
    }
    // the whole spec: select its start tag, which is where its content model goes
    if (!spec?.range || !this.host) return;
    const close = this.host.read().indexOf(">", spec.range.start);
    const end = close < 0 || close > spec.range.end ? spec.range.end : close + 1;
    this.host.revealSource?.({ start: spec.range.start, end });
  }

  /**
   * Where this ODD's classSpecs delete `att` from `cls`, or all of `cls`: the
   * attDef or the classSpec. Undefined when the deletion comes from a parent ODD.
   */
  private classDeletionRange(cls: string, att: string): { start: number; end: number } | undefined {
    for (const spec of [...(this.model?.classSpecs ?? [])].reverse()) {
      if (spec.ident !== cls) continue;
      if (spec.mode === "delete") return spec.range;
      const def = spec.attributes?.find((d) => d.ident === att);
      if (def) return def.mode === "delete" ? def.range : undefined;
    }
    return undefined;
  }

  /** An action showing the deletion in the source; it reads the offsets again after writing a pending edit. */
  private classDeletionSource(cls: string, att: string): (() => void) | undefined {
    if (!this.classDeletionRange(cls, att)) return undefined;
    return () => {
      this.flush();
      const range = this.classDeletionRange(cls, att);
      if (range) this.host?.revealSource?.(range);
    };
  }

  /** Show the nth attDef of an elementSpec in the source, after writing a pending edit. */
  private revealAttribute(ident: string, n: number) {
    this.flush();
    const range = this.model?.elementSpecs.find((s) => s.ident === ident)?.attributes?.[n]?.range;
    if (range) this.host?.revealSource?.(range);
  }

  private parentSpecOf(ident: string): ElementSpec | undefined {
    if (!this.parentText) return undefined;
    if (this.parentModel?.text !== this.parentText) {
      this.parentModel = { text: this.parentText, model: parseOdd(this.parentText) };
    }
    return this.parentModel.model.elementSpecs.find((s) => s.ident === ident);
  }

  /**
   * Whether the list leaves out the spec at `index`: in the processing view, one
   * with no processing rules, unless it is the one selected.
   */
  private leftOut(spec: ElementSpec, index: number): boolean {
    return this.view === "processing" && !this.showAll && !spec.models.length && index !== this.selected;
  }

  /** How many specs the processing view leaves out, with a switch to list them too. */
  private hiddenNote(model: OddModel, schema: boolean) {
    if (schema) return nothing;
    const count = model.elementSpecs.filter((s) => !s.models.length).length;
    if (!count) return nothing;
    const toggle = () => { this.showAll = !this.showAll; this.requestUpdate(); };
    return html` <button class="cap-note cap-toggle" @click=${toggle}
      data-tip=${this.showAll ? "Hide elementSpecs without processing rules" : "Also list elementSpecs without processing rules"}
      data-tip-place="right top"
      >${this.showAll ? "hide" : "show"} ${count} without rules</button>`;
  }

  /** Display order only: entries keep their index in the document. */
  private visibleSpecs(model: OddModel) {
    const f = this.filter.trim().toLowerCase();
    return model.elementSpecs
      .map((spec, index) => ({ spec, index }))
      .filter(({ spec, index }) => !this.leftOut(spec, index))
      .filter(({ spec }) => !f || spec.ident.toLowerCase().includes(f))
      .sort((a, b) => (a.spec.ident || "").localeCompare(b.spec.ident || "", undefined, { sensitivity: "base" }));
  }

  private pickFirstMatch() {
    const first = this.model && this.visibleSpecs(this.model)[0];
    if (first) this.select(first.index);
  }

  private select(index: number) {
    this.flush();
    this.selected = index;
    this.selectedModule = undefined;
    this.previewSpec = undefined;
    this.showMeta = false;
    this.requestUpdate();
  }

  private selectModule(key: string) {
    this.flush();
    this.selectedModule = key;
    this.previewSpec = undefined;
    this.showMeta = false;
    this.requestUpdate();
  }

  /** Show an element in the schema view: its elementSpec, or a blank one until it is edited. */
  private openElement(ident: string) {
    this.flush();
    const i = this.model?.elementSpecs.findIndex((s) => s.ident === ident) ?? -1;
    this.selectedModule = undefined;
    this.showMeta = false;
    if (i >= 0) {
      this.previewSpec = undefined;
      this.selected = i;
      this.scrollSelectedIntoView();
    } else {
      this.previewSpec = { ident, mode: "change", models: [] };
    }
    this.requestUpdate();
  }

  /**
   * Write the moduleRef for one module. An ODD with none of its own first gets
   * those it has from its parent or from TEI written out, as the change narrows them.
   */
  private setModule(key: string, choice: ModuleChoice | null) {
    if (!this.host || !this.model) return;
    this.flush();
    const before = this.host.read();
    let after = before;
    const { refs, from } = this.effectiveModules(this.model);
    let done = false;
    if (from !== undefined) {
      // in the order they had, the module changed in its place
      for (const ref of refs) {
        if (!ref.key) continue;
        if (ref.key !== key) after = setModuleRef(after, ref.key, { include: ref.include, except: ref.except });
        else {
          after = setModuleRef(after, key, choice);
          done = true;
        }
      }
    }
    if (!done) after = setModuleRef(after, key, choice);
    if (after !== before) this.host.write(after);
    this.reload();
  }

  private specList(model: OddModel): TemplateResult[] {
    // the mode badge matters only for schema customization, not for processing models
    const schema = this.view === "schema";
    return this.visibleSpecs(model).map(({ spec, index }) => html`
      <button class="spec-item ${index === this.selected && !this.selectedModule && !this.previewSpec && !this.showMeta ? "active" : ""}" @click=${() => this.select(index)}>
        <span class="ident">${spec.ident || "(no ident)"}</span>
        ${schema && spec.mode ? html`<span class="mode-badge ${spec.mode}">${spec.mode}</span>` : nothing}
      </button>`);
  }
}

/** Path of the nth <model> in document order, inside modelGrp and modelSequence too. */
function nthModelPath(models: ModelNode[], n: number): number[] | undefined {
  let left = n;
  const walk = (list: ModelNode[], prefix: number[]): number[] | undefined => {
    for (let i = 0; i < list.length; i++) {
      const path = [...prefix, i];
      if (list[i].type === "model") {
        if (--left === 0) return path;
      } else {
        const hit = walk(list[i].models, path);
        if (hit) return hit;
      }
    }
    return undefined;
  };
  return walk(models, []);
}

/** The browser parser's complaint about malformed XML, if any. */
function wellFormednessError(text: string): string | undefined {
  const err = new DOMParser().parseFromString(text, "application/xml").querySelector("parsererror");
  if (!err) return undefined;
  const msg = (err.querySelector("div")?.textContent ?? err.textContent ?? "").trim();
  return msg.split("\n")[0].replace(/^This page contains the following errors:\s*/, "") || "Malformed XML";
}

function stripRange(spec: ElementSpec): ElementSpec {
  const { range, ...rest } = spec;
  void range;
  return rest;
}

customElements.define("oddity-editor", OddEditor);
