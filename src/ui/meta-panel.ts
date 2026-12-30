import { LitElement, html, nothing, type TemplateResult } from "lit";
import { live } from "lit/directives/live.js";
import type { OddMeta } from "../model/oddTypes.ts";
import type { MetaField, MetaTargets } from "../model/metaEdit.ts";
import { CLOSE } from "./icons.ts";

const TEI_NS = "http://www.tei-c.org/ns/1.0";

/**
 * The ODD's own metadata, as the old TEI Publisher editor showed it: title,
 * short title and description from the teiHeader, the base ODD and the
 * namespace from the schemaSpec, and the external CSS file. The panel edits
 * the parsed meta in place — the same object <oddity-editor> holds, so a
 * re-render mid-typing keeps the draft — and reports each changed field
 * upward; the editor writes the fields through setMetaField.
 */
export class MetaPanel extends LitElement {
  static properties = {
    meta: { attribute: false },
    targets: { attribute: false },
    /** The namespace the ODD inherits when it has none of its own. */
    inheritedNs: { attribute: false },
    /** The base ODD the inherited namespace comes from. */
    parentName: { attribute: false },
    /** Called when the close button is clicked. */
    onClose: { attribute: false },
  };
  declare meta: OddMeta;
  declare targets: MetaTargets;
  declare inheritedNs?: string;
  declare parentName?: string;
  declare onClose?: () => void;

  createRenderRoot() {
    return this;
  }

  private changed(field: MetaField) {
    this.dispatchEvent(new CustomEvent("odd-meta-change", { detail: field, bubbles: true, composed: true }));
  }

  /** Whether the form may edit `field`: true, or the reason shown beside it. */
  private target(field: MetaField): true | string {
    return this.targets?.[field] ?? true;
  }

  /** A labelled text field bound to one meta property. */
  private textField(
    field: MetaField,
    label: string,
    options: { placeholder?: string; mono?: boolean; tip?: string } = {},
  ): TemplateResult {
    const target = this.target(field);
    const ok = target === true;
    return html`
      <div class="field meta-field" data-tip=${options.tip ?? nothing} data-tip-place="left top">
        <span>${label}</span>
        <input
          type="text"
          class=${options.mono ? "mono" : ""}
          ?disabled=${!ok}
          placeholder=${options.placeholder ?? nothing}
          .value=${live(this.meta?.[field] ?? "")}
          @input=${(e: Event) => {
            this.meta[field] = (e.target as HTMLInputElement).value;
            this.changed(field);
          }}
        />
        ${ok ? nothing : html`<div class="field-warn">${target}</div>`}
      </div>
    `;
  }

  /** The namespace: a checkbox for having one of its own, and the URI. */
  private nsField(): TemplateResult {
    const ns = this.meta?.ns;
    const custom = ns !== undefined && ns !== TEI_NS;
    const target = this.target("ns");
    const ok = target === true;
    return html`
      <div class="field meta-field">
        <span>Namespace</span>
        <label class="inline ns-check">
          <input
            type="checkbox"
            .checked=${custom}
            ?disabled=${!ok}
            @change=${(e: Event) => {
              const on = (e.target as HTMLInputElement).checked;
              if (on) {
                // Checking the box saves at once: with no URI typed the empty
                // value is written as ns="", which means no namespace at all
                // (as for JATS); only unchecking removes the attribute.
                this.meta.ns = ns && ns !== TEI_NS ? ns : "";
                this.changed("ns");
                this.requestUpdate();
                this.querySelector<HTMLInputElement>(".ns-uri")?.focus();
              } else {
                this.meta.ns = undefined;
                this.changed("ns");
                this.requestUpdate();
              }
            }}
          />
          Use a different namespace than TEI
        </label>
        <input
          type="text"
          class="mono ns-uri"
          ?disabled=${!ok || !custom}
          placeholder="http://example.org/ns"
          data-tip="Written to schemaSpec/@ns. Empty with the box checked means no namespace at all, as for JATS."
          data-tip-place="left top"
          .value=${live(ns ?? "")}
          @input=${(e: Event) => {
            this.meta.ns = (e.target as HTMLInputElement).value;
            this.changed("ns");
          }}
        />
        ${ok ? nothing : html`<div class="field-warn">${target}</div>`}
        ${this.inheritedNs && this.inheritedNs !== TEI_NS && ns === undefined
          ? html`<div class="note">
              This ODD has no namespace of its own and inherits <code>${this.inheritedNs}</code>${this.parentName
                ? html` from <code>${this.parentName}</code>`
                : nothing}. Check the box and enter a namespace to override it.
            </div>`
          : nothing}
      </div>
    `;
  }

  render(): TemplateResult {
    if (!this.meta) return html``;
    return html`
      <div class="meta-panel">
        <div class="meta-head">
          <span class="meta-title">ODD settings</span>
          ${this.meta.ident ? html`<span class="meta-ident">${this.meta.ident}</span>` : nothing}
          <span class="spacer"></span>
          ${this.onClose
            ? html`<button class="icon" aria-label="Close settings" data-tip="Close and return to the selected element"
                data-tip-place="left top" @click=${() => this.onClose?.()}>${CLOSE}</button>`
            : nothing}
        </div>
        <div class="section">
          <div class="section-head">Identification</div>
          ${this.textField("title", "Title", { tip: "Written to <title> in the ODD's teiHeader" })}
          ${this.textField("titleShort", "Short title", { tip: 'Written to <title type="short"> in the teiHeader' })}
          ${this.textField("description", "Description", { tip: "Written as <desc> inside the ODD's <title>" })}
        </div>
        <div class="section">
          <div class="section-head">Vocabulary and inheritance</div>
          ${this.textField("source", "Base ODD", {
            mono: true,
            placeholder: "[ODD to inherit from]",
            tip: "Written to schemaSpec/@source. Changing it changes the models and schema this ODD inherits.",
          })}
          ${this.nsField()}
        </div>
        <div class="section">
          <div class="section-head">Output</div>
          ${this.textField("cssFile", "External CSS file", {
            mono: true,
            placeholder: "[External CSS file with additional class definitions]",
            tip: 'Written to <rendition source="…"> in the ODD\'s <tagsDecl>',
          })}
        </div>
      </div>
    `;
  }
}

customElements.define("oddity-meta-panel", MetaPanel);
