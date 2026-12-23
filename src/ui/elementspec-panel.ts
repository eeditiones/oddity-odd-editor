import { LitElement, html, nothing, type TemplateResult } from "lit";
import { type ElementSpec, type ModelNode, type ModelType, MODES } from "../model/oddTypes.ts";
import { ModelCard, emptyModel } from "./model-card.ts";
import { ModelOpenState } from "./model-open-state.ts";
import { onDragStart, onDragOver, onDragLeave, onDrop, onDragEnd } from "./dnd.ts";
import {
  copyElementSpec,
  pasteModel,
  hasModelClip,
  onClipChange,
} from "./clipboard.ts";
import { validateXmlFragment } from "../model/templateValidation.ts";
import "./codemirror.ts";
import "./model-card.ts";
import { COPY, PASTE, TRASH } from "./icons.ts";

void ModelCard;

/** An `<elementSpec>` accepts all three rule types directly. */
const SPEC_RULE_TYPES: ModelType[] = ["model", "modelGrp", "modelSequence"];

/**
 * The main panel: one selected elementSpec — its ident, mode, description, a
 * toolbar, and the list of top-level model cards. Owns the spec's top-level
 * `models` array for add / move / remove / duplicate; persistence flows up via
 * `odd-change`.
 */
/** Parts of an elementSpec the schema view edits. */
const SCHEMA_EDITED = new Set(["attList", "classes", "content"]);

export class ElementSpecPanel extends LitElement {
  static properties = {
    spec: { attribute: false },
    specIndex: { type: Number },
    modelOpenState: { attribute: false },
    onDelete: { attribute: false },
    channel: { attribute: false },
  };
  declare spec: ElementSpec;
  declare specIndex: number;
  declare modelOpenState: ModelOpenState;
  declare onDelete?: () => void;
  /** Output mode of the preview, to mark the rule that fires for it. */
  declare channel?: string;

  private unsubClip?: () => void;
  /** Expanded models during a drag and drop; expansion is keyed by path, which a move changes. */
  private openBeforeMove?: Set<ModelNode>;

  createRenderRoot() {
    return this;
  }

  connectedCallback() {
    super.connectedCallback();
    this.unsubClip = onClipChange(() => this.requestUpdate());
    this.addEventListener("odd-before-move", this.beforeMove);
    this.addEventListener("odd-moved", this.afterMove);
  }

  private beforeMove = () => {
    if (this.spec) this.openBeforeMove = this.modelOpenState?.openModels(this.specIndex, this.spec.models);
  };

  private afterMove = () => {
    if (this.spec && this.openBeforeMove) this.modelOpenState?.restoreOpen(this.specIndex, this.spec.models, this.openBeforeMove);
    this.openBeforeMove = undefined;
  };

  disconnectedCallback() {
    super.disconnectedCallback();
    this.unsubClip?.();
    this.removeEventListener("odd-before-move", this.beforeMove);
    this.removeEventListener("odd-moved", this.afterMove);
  }

  private changed() {
    this.requestUpdate();
    this.dispatchEvent(
      new CustomEvent("odd-change", { bubbles: true, composed: true })
    );
  }

  /** After a drag and drop: a move between lists changes cards beyond this panel. */
  private moved() {
    this.changed();
    this.dispatchEvent(new CustomEvent("odd-moved", { bubbles: true, composed: true }));
  }

  /**
   * The element's own `<desc>`. Edited as markup rather than plain text: a
   * `<desc>` may carry phrase-level markup such as `<gi>` and `<ref>`, and
   * flattening it would quietly drop that on the next save.
   */
  /** What else the elementSpec holds: the schema view edits some of it, the rest is kept. */
  private otherParts(spec: ElementSpec): TemplateResult | typeof nothing {
    const all = [...(spec.attributes ? ["attList"] : []), ...(spec.otherChildren ?? [])];
    const schema = all.filter((n) => SCHEMA_EDITED.has(n)), kept = all.filter((n) => !SCHEMA_EDITED.has(n));
    if (!all.length) return nothing;
    const names = (list: string[]) => list.map((n, i) => html`${i ? ", " : ""}<code>${n}</code>`);
    return html`<div class="note">
      ${schema.length ? html`<div>Also defines ${names(schema)} – edit ${schema.length > 1 ? "them" : "it"} in the Schema view.</div>` : nothing}
      ${kept.length ? html`<div>Also defines ${names(kept)} – kept as written when you save.</div>` : nothing}
    </div>`;
  }

  private descField(spec: ElementSpec): TemplateResult {
    const error = validateXmlFragment(spec.desc ?? "");
    return html`
      <div class="field spec-desc ${error ? "invalid" : ""}">
        <span>Description</span>
        <oddity-cm-field
          language="xml"
          .value=${spec.desc ?? ""}
          @cm-change=${(e: CustomEvent<string>) => {
            spec.desc = e.detail || undefined;
            this.changed();
          }}
        ></oddity-cm-field>
        ${error
          ? html`<div class="field-error" role="alert">${error}</div>`
          : nothing}
      </div>
    `;
  }

  render(): TemplateResult {
    const spec = this.spec;
    if (!spec) {
      return html`<div class="empty-main">Select an element on the left.</div>`;
    }
    const addModel = (type: ModelType) => {
      spec.models.unshift(emptyModel(type));
      this.changed();
    };
    // Rules are tried in order; the first one without a predicate catches the rest
    const ch = this.channel;
    const forChannel = (m: { output?: string }) => !ch || !m.output || m.output === ch || m.output === "opm-" + ch;
    const fallback = ch ? spec.models.findIndex((m) => forChannel(m) && !m.predicate) : -1;
    return html`
      <div class="spec-head">
        <input
          class="ident"
          type="text"
          .value=${spec.ident}
          @input=${(e: Event) => {
            spec.ident = (e.target as HTMLInputElement).value;
            this.dispatchEvent(
              new CustomEvent("spec-ident-change", { bubbles: true, composed: true })
            );
            this.changed();
          }}
        />
        <label class="mode">
          MODE:
          <select
            @change=${(e: Event) => {
              spec.mode = (e.target as HTMLSelectElement).value || undefined;
              this.changed();
            }}
          >
            <option value="" ?selected=${!spec.mode}>(none)</option>
            ${MODES.map(
              (m) => html`<option value=${m} ?selected=${spec.mode === m}>${m}</option>`
            )}
          </select>
        </label>
        <span class="spacer"></span>
        <div class="spec-actions">
          <button data-tip="Add model" data-tip-place="left top" @click=${() => addModel("model")}>+ model</button>
          <button data-tip="Add modelSequence" data-tip-place="bottom top" @click=${() => addModel("modelSequence")}>+ sequence</button>
          <button data-tip="Add modelGrp" data-tip-place="bottom top" @click=${() => addModel("modelGrp")}>+ group</button>
          <button
            class="icon"
            data-tip="Copy elementSpec"
            data-tip-place="bottom top"
            @click=${() => copyElementSpec(spec)}
          >${COPY}</button>
          ${hasModelClip()
            ? html`<button
                class="icon"
                aria-label="Paste model"
                data-tip="Paste model"
                data-tip-place="bottom top"
                @click=${() => {
                  const c = pasteModel();
                  if (c) {
                    spec.models.unshift(c);
                    this.changed();
                  }
                }}
              >${PASTE}</button>`
            : nothing}
          <button class="icon danger" data-tip="Delete element" data-tip-place="bottom top" @click=${() => this.onDelete?.()}>${TRASH}</button>
        </div>
      </div>

      ${spec.hasUnmodeled
        ? html`<div class="warn">
            A rule below contains markup the form doesn't edit. It survives as
            long as you leave that rule alone — editing one of its fields
            rebuilds the rule from the fields shown here, and drops the rest.
          </div>`
        : nothing}

      ${this.otherParts(spec)}

      ${this.descField(spec)}

      <div class="models">
        ${spec.models.length === 0
          ? html`<div class="empty-models">No models yet — add one above.</div>`
          : spec.models.map(
              (m, i) => html`
                <oddity-model-card
                  .model=${m}
                  .index=${i}
                  .count=${spec.models.length}
                  .specIndex=${this.specIndex}
                  .path=${[i]}
                  .modelOpenState=${this.modelOpenState}
                  .siblingTypes=${SPEC_RULE_TYPES}
                  .fires=${i === fallback}
                  .elsewhere=${!forChannel(m)}
                  @dragstart=${(e: DragEvent) => onDragStart(e, spec.models, i)}
                  @dragover=${(e: DragEvent) => onDragOver(e, spec.models, i, SPEC_RULE_TYPES)}
                  @dragleave=${(e: DragEvent) => onDragLeave(e)}
                  @drop=${(e: DragEvent) => {
                    if (onDrop(e)) this.moved();
                  }}
                  @dragend=${() => onDragEnd()}
                  .onRemove=${(idx: number) => {
                    spec.models.splice(idx, 1);
                    this.changed();
                  }}
                  .onPaste=${(idx: number) => {
                    const c = pasteModel();
                    if (c) {
                      spec.models.splice(idx + 1, 0, c);
                      this.changed();
                    }
                  }}
                ></oddity-model-card>
              `
            )}
      </div>
    `;
  }
}

customElements.define("oddity-elementspec", ElementSpecPanel);
