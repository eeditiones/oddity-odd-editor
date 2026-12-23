import { LitElement, html, nothing, type TemplateResult } from "lit";
import { live } from "lit/directives/live.js";
import type { ElementSpec, ModuleRef } from "../model/oddTypes.ts";
import { chosen, toggleElement, type ModuleChoice } from "../model/schemaEdit.ts";
import { elementsOf, type TeiIndex } from "../schema/teiIndex.ts";

/**
 * The schema view's panel for one TEI module: whether the ODD uses it, and which
 * of its elements. Changes go up through `onChoice`, as the moduleRef to write.
 */
export class ModulePanel extends LitElement {
  static properties = {
    index: { attribute: false },
    module: { attribute: false },
    ref: { attribute: false },
    specs: { attribute: false },
    inherited: { attribute: false },
  };
  declare index: TeiIndex;
  declare module: string;
  declare ref?: ModuleRef;
  declare specs: ElementSpec[];
  /**
   * Set when the ODD has no moduleRefs of its own: the ODD they come from, or ""
   * for all of TEI.
   */
  declare inherited?: string;
  /** The moduleRef to write, or null to remove it. */
  onChoice?: (choice: ModuleChoice | null) => void;
  /** Open an element in the schema view. */
  onOpen?: (ident: string) => void;

  private filter = "";

  createRenderRoot() {
    return this;
  }

  render(): TemplateResult {
    const all = elementsOf(this.index, this.module);
    const info = this.index.modules[this.module];
    const used = !!this.ref;
    const taken = new Set(chosen(this.ref, all));
    const deleted = new Set(this.specs.filter((s) => s.mode === "delete").map((s) => s.ident));
    const customized = new Set(this.specs.filter((s) => s.mode !== "delete").map((s) => s.ident));
    const f = this.filter.trim().toLowerCase();
    const shown = all.filter((e) => !f || e.toLowerCase().includes(f));
    const count = all.filter((e) => taken.has(e) && !deleted.has(e)).length;
    const unknown = (this.ref?.include ?? []).filter((e) => !all.includes(e));
    const toggle = (e: string, on: boolean) => this.onChoice?.(toggleElement(this.ref, all, e, on));
    return html`
      <div class="spec-head">
        <span class="schema-ident">${this.module}</span>
        <span class="mode-badge">module</span>
        <label class="inline module-use">
          <input type="checkbox" .checked=${live(used)}
            @change=${(e: Event) => this.onChoice?.((e.target as HTMLInputElement).checked ? {} : null)} />
          use this module
        </label>
      </div>
      ${info?.desc ? html`<p class="tei-desc">${info.desc}</p>` : nothing}
      ${this.inherited !== undefined
        ? html`<div class="note">
            This ODD declares no modules of its own, so its schema has
            ${this.inherited ? html`the modules of <code>${this.inherited}</code>` : "all of TEI"}.
          </div>`
        : nothing}
      ${all.length === 0
        ? html`<div class="note">This module defines no elements, only the classes, macros and datatypes others build on.</div>`
        : html`
          <div class="module-tools">
            <span class="module-count">${count} of ${all.length} elements</span>
            <span class="spacer"></span>
            <button class="btn" @click=${() => this.onChoice?.({})}>All</button>
            <button class="btn" @click=${() => this.onChoice?.(null)}>None</button>
            <input class="odd-filter" type="search" placeholder="Filter" .value=${live(this.filter)}
              @input=${(e: Event) => { this.filter = (e.target as HTMLInputElement).value; this.requestUpdate(); }} />
          </div>
          <div class="element-list">
            ${shown.map((e) => this.row(e, taken.has(e), deleted.has(e), customized.has(e), toggle))}
          </div>`}
      ${unknown.length
        ? html`<div class="note">Also included, unknown to TEI ${this.index.release}: ${unknown.map((e) => html`<code>${e}</code> `)}</div>`
        : nothing}
    `;
  }

  private row(e: string, on: boolean, deleted: boolean, customized: boolean,
    toggle: (e: string, on: boolean) => void): TemplateResult {
    const desc = this.index.elements[e]?.desc ?? "";
    return html`
      <div class="element-row ${on && !deleted ? "" : "off"}"
        data-tip-place="left top" data-tip-title=${desc ? `Attributes of ${e}` : nothing} data-tip=${desc || `Attributes of ${e}`}>
        <input type="checkbox" aria-label=${`include ${e}`} .checked=${live(on && !deleted)} ?disabled=${deleted}
          data-tip=${deleted ? "Removed by an elementSpec with mode=\"delete\"" : nothing}
          @change=${(ev: Event) => toggle(e, (ev.target as HTMLInputElement).checked)} />
        <button class="element-name" @click=${() => this.onOpen?.(e)}>${e}</button>
        ${customized ? html`<span class="mode-badge">customized</span>` : nothing}
        ${deleted ? html`<span class="mode-badge delete">deleted</span>` : nothing}
        <span class="element-desc">${desc}</span>
      </div>`;
  }
}

customElements.define("oddity-module-panel", ModulePanel);
