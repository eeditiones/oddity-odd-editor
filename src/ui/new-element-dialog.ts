import { LitElement, html, nothing, type PropertyValues, type TemplateResult } from "lit";
import { live } from "lit/directives/live.js";
import type { NewElement } from "../model/edit.ts";
import type { TeiIndex } from "../schema/teiIndex.ts";

/** Content models offered for a new element; the ODD's source takes anything else. */
const CONTENT: { key: string; label: string; xml: string }[] = [
  { key: "phrase", label: "Phrase-level content (text and inline elements)", xml: '<macroRef key="macro.phraseSeq"/>' },
  { key: "para", label: "Paragraph content (text, inline and some block elements)", xml: '<macroRef key="macro.paraContent"/>' },
  { key: "text", label: "Text only", xml: "<textNode/>" },
  { key: "empty", label: "Empty", xml: "<empty/>" },
];

type ClassKind = "models" | "atts";

/**
 * Asks what a new element needs that the schema view can't edit afterwards:
 * namespace, class membership and content model. Shown as a modal dialog;
 * `onCreate` gets the answer, `onCancel` is called when it is dismissed.
 */
export class NewElementDialog extends LitElement {
  static properties = {
    index: { attribute: false },
    ident: { attribute: false },
    namespaces: { attribute: false },
    error: { attribute: false },
  };
  declare index: TeiIndex;
  /** The name typed in the element list. */
  declare ident: string;
  /** Namespaces the ODD's added elements already use, most used first. */
  declare namespaces: string[];
  /** Why the last attempt failed, e.g. a name already taken. */
  declare error?: string;
  onCreate?: (el: NewElement) => void;
  onCancel?: () => void;

  private name = "";
  private ns = "";
  private desc = "";
  private content = "phrase";
  private chosen: Record<ClassKind, Set<string>> = { models: new Set(), atts: new Set(["att.global"]) };
  private filters: Record<ClassKind, string> = { models: "", atts: "" };

  createRenderRoot() {
    return this;
  }

  willUpdate(changed: PropertyValues<this>) {
    if (changed.has("ident")) this.name = this.ident ?? "";
    if (changed.has("namespaces") && !this.ns) this.ns = this.namespaces?.[0] ?? "";
  }

  firstUpdated() {
    this.querySelector("dialog")?.showModal();
    // after the event that opened the dialog is through, so it doesn't reach the form
    requestAnimationFrame(() => this.querySelector<HTMLInputElement>(".new-element-ns")?.focus());
  }

  private create(e: Event) {
    e.preventDefault();
    this.onCreate?.({
      ident: this.name,
      ns: this.ns,
      desc: this.desc,
      classes: [...this.chosen.models, ...this.chosen.atts],
      content: CONTENT.find((c) => c.key === this.content)?.xml,
    });
  }

  render(): TemplateResult {
    const set = (f: (v: string) => void) => (e: Event) => { f((e.target as HTMLInputElement).value); this.requestUpdate(); };
    return html`
      <dialog class="oddity-dialog oddity-new-element" @cancel=${(e: Event) => { e.preventDefault(); this.onCancel?.(); }}>
        <form @submit=${(e: Event) => this.create(e)}>
          <h2>New element</h2>
          <p class="hint">TEI ${this.index.release} has no element of this name, so the ODD adds one (mode="add").
            Its classes and content model can be changed later in the XML source.</p>
          <div class="ne-grid">
            <label for="ne-name">Name</label>
            <input id="ne-name" class="mono" required .value=${live(this.name)} @input=${set((v) => (this.name = v))} />
            <label for="ne-ns">Namespace</label>
            <div>
              <input id="ne-ns" class="new-element-ns mono" list="ne-ns-list" placeholder="TEI namespace"
                .value=${live(this.ns)} @input=${set((v) => (this.ns = v))} />
              <datalist id="ne-ns-list">${this.namespaces.map((n) => html`<option value=${n}></option>`)}</datalist>
              ${this.ns.trim() ? nothing : html`<div class="hint">Empty puts it in the TEI namespace; TEI asks for a namespace of your own.</div>`}
            </div>
            <label for="ne-desc">Description</label>
            <input id="ne-desc" .value=${live(this.desc)} @input=${set((v) => (this.desc = v))} />
            <label for="ne-content">Content</label>
            <select id="ne-content" .value=${live(this.content)} @change=${set((v) => (this.content = v))}>
              ${CONTENT.map((c) => html`<option value=${c.key} ?selected=${c.key === this.content}>${c.label}</option>`)}
            </select>
          </div>
          ${this.classPicker("models", "Model classes", "where it may occur")}
          ${this.classPicker("atts", "Attribute classes", "which attributes it gets")}
          ${this.error ? html`<div class="odd-add-error">${this.error}</div>` : nothing}
          <div class="oddity-dialog-buttons">
            <button type="button" class="btn" @click=${() => this.onCancel?.()}>Cancel</button>
            <button type="submit" class="btn primary">Add element</button>
          </div>
        </form>
      </dialog>`;
  }

  private classPicker(kind: ClassKind, title: string, what: string): TemplateResult {
    const all = kind === "models" ? this.index.models ?? {} : this.index.classes;
    const chosen = this.chosen[kind];
    const f = this.filters[kind].trim().toLowerCase();
    const shown = Object.keys(all).sort()
      .filter((c) => !f || c.toLowerCase().includes(f) || all[c].desc?.toLowerCase().includes(f));
    const toggle = (c: string, on: boolean) => {
      if (on) chosen.add(c);
      else chosen.delete(c);
      this.requestUpdate();
    };
    return html`
      <fieldset class="ne-classes">
        <legend>${title} <span>${what}</span></legend>
        <div class="ne-chosen">
          ${chosen.size
            ? [...chosen].map((c) => html`<span class="ne-chip"><code>${c}</code>
                <button type="button" aria-label="Remove ${c}" @click=${() => toggle(c, false)}>×</button></span>`)
            : html`<span class="hint">none chosen</span>`}
        </div>
        <input class="odd-filter ne-filter" type="search" placeholder="Filter by name or description" .value=${live(this.filters[kind])}
          @input=${(e: Event) => { this.filters[kind] = (e.target as HTMLInputElement).value; this.requestUpdate(); }} />
        <div class="element-list ne-list">
          ${shown.map((c) => html`
            <label class="element-row ${chosen.has(c) ? "" : "off"}">
              <input type="checkbox" .checked=${live(chosen.has(c))}
                @change=${(e: Event) => toggle(c, (e.target as HTMLInputElement).checked)} />
              <code class="element-name">${c}</code>
              <span class="element-desc" data-tip=${all[c].desc ?? ""}>${all[c].desc ?? ""}</span>
            </label>`)}
        </div>
      </fieldset>`;
  }
}

customElements.define("oddity-new-element", NewElementDialog);
