import { LitElement, html, nothing, type TemplateResult } from "lit";
import {
  type ModelNode,
  type ModelType,
  BEHAVIOURS,
  BEHAVIOUR_PARAMS,
  CONTENT_PARAM,
  type Param,
  OUTPUTS,
  RULE_SCHEMA,
  SCOPES,
  isXmlTemplateOutput,
} from "../model/oddTypes.ts";
import { onDragStart, onDragOver, onDragOverEnd, onDragLeave, onDrop, onDragEnd } from "./dnd.ts";
import {
  copyModel,
  pasteModel,
  modelClipType,
  onClipChange,
} from "./clipboard.ts";
import "./codemirror.ts";
import { ADD, COPY, PASTE, TRASH } from "./icons.ts";
import type { CmField } from "./codemirror.ts";
import { ModelOpenState, modelPathKey } from "./model-open-state.ts";
import { validateTemplateXml, validateXmlFragment } from "../model/templateValidation.ts";
import { XML_COMMANDS, keyLabel } from "./xmlCommands.ts";
import { onXPathChecked, xpathProblem } from "./hooks.ts";

const CUSTOM = "__custom__";

/** A `<desc>` as one line of plain text, for the card header. */
function descText(desc: string | undefined): string {
  if (!desc) return "";
  return desc
    .replace(/<[^>]*>/g, "")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

let cardCount = 0;

/** Everything an `<elementSpec>` itself accepts, the default container. */
const ALL_RULE_TYPES: ModelType[] = ["model", "modelGrp", "modelSequence"];

const ADD_LABELS: Record<ModelType, string> = {
  model: "model",
  modelGrp: "group",
  modelSequence: "sequence",
};

/**
 * Editor for one model / modelGrp / modelSequence rule and (recursively) its
 * nested models. Mutates the model object in place and bubbles a composed
 * `odd-change` event so the root can persist the whole elementSpec; structural
 * operations on this card itself (remove / move / duplicate) are delegated to
 * the owning container via callback properties.
 */
export class ModelCard extends LitElement {
  static properties = {
    model: { attribute: false },
    index: { type: Number },
    count: { type: Number },
    onRemove: { attribute: false },
    onPaste: { attribute: false },
    specIndex: { type: Number },
    path: { attribute: false },
    modelOpenState: { attribute: false },
    siblingTypes: { attribute: false },
    fires: { type: Boolean },
    elsewhere: { type: Boolean },
    custom: { type: Boolean, state: true },
  };
  declare model: ModelNode;
  declare index: number;
  declare count: number;
  declare onRemove?: (i: number) => void;
  /** Insert the clipboard model immediately after the given index. */
  declare onPaste?: (i: number) => void;
  declare specIndex: number;
  declare path: number[];
  declare modelOpenState: ModelOpenState;
  /** Rule types this card's container accepts, for gating a sibling paste. */
  declare siblingTypes: ModelType[];
  /** First top-level rule without a predicate for the current output mode. */
  declare fires: boolean;
  /** Rule for an output other than the current mode. */
  declare elsewhere: boolean;
  /** True while the behaviour is being edited as a free-text custom value. */
  declare custom: boolean;

  constructor() {
    super();
    this.index = 0;
    this.count = 1;
    this.specIndex = 0;
    this.path = [];
    this.siblingTypes = ALL_RULE_TYPES;
    this.custom = false;
    this.fires = false;
    this.elsewhere = false;
  }

  private isOpen(): boolean {
    return this.modelOpenState?.isOpen(this.specIndex, this.path) ?? false;
  }

  private toggleOpen(): void {
    this.modelOpenState?.toggle(this.specIndex, this.path);
  }

  willUpdate(changed: Map<string, unknown>) {
    // When a different model is bound to this (reused) card, derive custom mode
    // from its behaviour; toggles during editing of the same model persist.
    if (changed.has("model")) {
      const b = this.model?.behaviour;
      this.custom = !!b && !BEHAVIOURS.includes(b);
    }
  }

  private unsubClip?: () => void;
  private unsubXPath?: () => void;

  createRenderRoot() {
    return this; // light DOM, so the shared stylesheet applies
  }

  connectedCallback() {
    super.connectedCallback();
    this.unsubClip = onClipChange(() => this.requestUpdate());
    this.unsubXPath = onXPathChecked(() => this.requestUpdate());
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this.unsubClip?.();
    this.unsubXPath?.();
  }

  private changed() {
    this.requestUpdate();
    this.dispatchEvent(
      new CustomEvent("odd-change", { bubbles: true, composed: true })
    );
  }

  /** After a drag and drop: a move between lists changes cards beyond this one. */
  private moved() {
    this.changed();
    this.dispatchEvent(new CustomEvent("odd-moved", { bubbles: true, composed: true }));
  }

  render() {
    const m = this.model;
    return html`
      <div class="model ${this.isOpen() ? "open" : ""} ${this.elsewhere ? "elsewhere" : ""}" data-model-path=${modelPathKey(this.path)}>
        <div class="model-head" @click=${() => this.toggleOpen()}>
          <span
            class="grip"
            draggable="true"
            title="Drag to reorder"
            @click=${(e: Event) => e.stopPropagation()}
          >⠿</span>
          <span class="twisty">${this.isOpen() ? "▾" : "▸"}</span>
          <span class="model-title">
            ${m.type}
            ${m.type === "model" && m.behaviour
              ? html`<em class="beh">[${m.behaviour}]</em>`
              : nothing}
          </span>
          ${m.output ? html`<span class="tag">${m.output}</span>` : nothing}
          ${m.predicate
            ? html`<code class="pred">${m.predicate}</code>`
            : nothing}
          ${descText(m.desc)
            ? html`<span class="head-desc" title=${descText(m.desc)}>${descText(m.desc)}</span>`
            : html`<span class="spacer"></span>`}
          ${this.fires
            ? html`<span class="fires" title="Applies to this output mode whenever no rule above it matches">default</span>`
            : nothing}
          ${this.toolbar()}
        </div>
        ${this.isOpen() ? this.body() : nothing}
      </div>
    `;
  }

  /** True when the clipboard rule may sit alongside this one in its container. */
  private pasteableSibling(): boolean {
    const clip = modelClipType();
    return clip !== null && this.siblingTypes.includes(clip);
  }

  private toolbar(): TemplateResult {
    const stop = (fn: () => void) => (e: Event) => {
      e.stopPropagation();
      fn();
    };
    return html`
      <span class="model-tools" @click=${(e: Event) => e.stopPropagation()}>
        <button class="icon" aria-label="Copy model" @click=${stop(() => copyModel(this.model))}>${COPY}</button>
        ${this.pasteableSibling()
          ? html`<button
              class="icon"
              aria-label="Paste model after this one"
              @click=${stop(() => this.onPaste?.(this.index))}
            >${PASTE}</button>`
          : nothing}
        <button class="icon" aria-label="Delete" @click=${stop(() => this.onRemove?.(this.index))}>${TRASH}</button>
      </span>`;
  }

  private body(): TemplateResult {
    const m = this.model;
    const allow = RULE_SCHEMA[m.type];
    return html`
      <div class="model-body">
        <div class="row">
          ${this.select(
            "Output",
            m.output ?? "",
            ["", ...OUTPUTS],
            (v) => (m.output = v || undefined)
          )}
          ${this.gated(allow.pbMode, m.mode !== undefined, () =>
            this.text("Mode (pb:mode)", m.mode ?? "", (v) => (m.mode = v || undefined))
          )}
          <label class="inline src-rend">
            <input
              type="checkbox"
              ?checked=${!!m.sourcerend}
              @change=${(e: Event) => {
                m.sourcerend = (e.target as HTMLInputElement).checked;
                this.changed();
              }}
            />Use source rendition
          </label>
        </div>

        ${this.descField(m)}

        ${this.gated(allow.predicate, !!m.predicate, () => {
          const check = this.xpathCheck(m, m.predicate);
          return html`
          <div class="field ${check.cls}" @focusin=${() => this.editingXPath.add(m)} @focusout=${() => this.leftXPath(m)}>
            <span>Predicate</span>
            <oddity-cm-field
              language="xquery"
              .value=${m.predicate ?? ""}
              @cm-change=${(e: CustomEvent<string>) => {
                m.predicate = e.detail || undefined;
                this.changed();
              }}
            ></oddity-cm-field>
            ${check.message}
          </div>
        `;
        })}

        ${allow.behaviour ? this.behaviourField() : nothing}

        ${this.gated(allow.cssClass, m.css !== undefined, () =>
          this.text("CSS Class", m.css ?? "", (v) => (m.css = v || undefined))
        )}

        ${this.gated(allow.template, m.template !== undefined, () =>
          this.templateField()
        )}

        ${this.gated(allow.params, m.params.length > 0, () =>
          this.paramsSection()
        )}
        ${this.gated(allow.renditions > 0, m.renditions.length > 0, () =>
          this.renditionsSection(allow.renditions)
        )}
        ${this.gated(allow.nested.length > 0, m.models.length > 0, () =>
          this.nestedModels(allow.nested)
        )}
      </div>
    `;
  }

  /**
   * Render a field only where the ODD content model allows it, so the form
   * can't be used to build invalid ODD. A value that is nonetheless already in
   * the file is still shown, flagged, rather than hidden while the serializer
   * quietly drops it.
   */
  private gated(
    allowed: boolean,
    present: boolean,
    render: () => TemplateResult
  ): TemplateResult | typeof nothing {
    if (allowed) {
      return render();
    }
    if (!present) {
      return nothing;
    }
    return html`<div
      class="schema-violation"
      title="The ODD schema does not allow this on <${this.model
        .type}>; it is dropped when this rule is saved."
    >
      ${render()}
    </div>`;
  }

  private behaviourField(): TemplateResult {
    const m = this.model;
    const showCustom =
      this.custom || (!!m.behaviour && !BEHAVIOURS.includes(m.behaviour));
    return html`
      <div class="row">
        <label class="field">
          <span>behaviour</span>
          <select
            @change=${(e: Event) => {
              const v = (e.target as HTMLSelectElement).value;
              if (v === CUSTOM) {
                this.custom = true;
                // Start the free-text field empty unless an unknown value is already set.
                m.behaviour =
                  m.behaviour && !BEHAVIOURS.includes(m.behaviour) ? m.behaviour : "";
              } else {
                this.custom = false;
                m.behaviour = v || undefined;
              }
              this.changed();
            }}
          >
            <option value="" ?selected=${!showCustom && !m.behaviour}>(none)</option>
            ${BEHAVIOURS.map(
              (b) =>
                html`<option value=${b} ?selected=${!showCustom && m.behaviour === b}>
                  ${b}
                </option>`
            )}
            <option value=${CUSTOM} ?selected=${showCustom}>custom…</option>
          </select>
        </label>
        ${showCustom
          ? this.text("Custom Behaviour", m.behaviour ?? "", (v) => (m.behaviour = v || undefined))
          : nothing}
      </div>
    `;
  }

  private templateField(): TemplateResult {
    const m = this.model;
    const xmlOutput = isXmlTemplateOutput(m.output);
    const templateError = xmlOutput
      ? validateTemplateXml(m.template ?? "")
      : undefined;
    const cmField = () => this.querySelector(".tmpl oddity-cm-field") as CmField | null;
    return html`
      <div class="field tmpl ${templateError ? "invalid" : ""}">
        <span>
          Template
          <span class="tmpl-tools">
            ${xmlOutput
              ? html`<button
                    type="button"
                    aria-label="Select element (${keyLabel(XML_COMMANDS.select.key)})"
                    @click=${() => cmField()?.run("select")}
                  >&lt;|&gt;</button>
                  <button
                    type="button"
                    aria-label="Surround with element (${keyLabel(XML_COMMANDS.surround.key)})"
                    @click=${() => cmField()?.run("surround")}
                  >&lt;...&gt;</button>
                  <button
                    type="button"
                    aria-label="Remove element tags (${keyLabel(XML_COMMANDS.remove.key)})"
                    @click=${() => cmField()?.run("remove")}
                  >&lt;X&gt;</button>`
              : nothing}
            <button
              type="button"
              aria-label="Insert content placeholder"
              @click=${() => cmField()?.insert("[[content]]")}
            >[[…]]</button>
          </span>
        </span>
        <oddity-cm-field
          language=${xmlOutput ? "xml" : "text"}
          .value=${m.template ?? ""}
          @cm-change=${(e: CustomEvent<string>) => {
            m.template = e.detail || undefined;
            this.changed();
          }}
        ></oddity-cm-field>
        ${templateError
          ? html`<div class="field-error" role="alert">${templateError}</div>`
          : nothing}
      </div>
    `;
  }

  private paramsSection(): TemplateResult {
    const m = this.model;
    return html`
      <div class="section">
        <div class="section-head">
          <strong>Parameters</strong>
          <button
            class="icon"
            aria-label="Add parameter"
            @click=${() => {
              m.params.push({ name: "", value: "", set: false });
              this.changed();
            }}
          >${ADD}</button>
        </div>
        ${m.params.map(
          (p, i) => {
            const check = this.xpathCheck(p, p.value);
            return html`
            <div class="row param">
              ${this.paramName(m, p)}
              <label class="field value ${check.cls}" @focusin=${() => this.editingXPath.add(p)} @focusout=${() => this.leftXPath(p)}>
                <span>Value</span>
                <oddity-cm-field
                  language="xquery"
                  .value=${p.value}
                  @cm-change=${(e: CustomEvent<string>) => {
                    p.value = e.detail;
                    this.changed();
                  }}
                ></oddity-cm-field>
                ${check.message}
              </label>
              <label class="inline">
                <input
                  type="checkbox"
                  ?checked=${p.set}
                  @change=${(e: Event) => {
                    p.set = (e.target as HTMLInputElement).checked;
                    this.changed();
                  }}
                />set
              </label>
              <button
                class="icon"
                aria-label="Remove"
                @click=${() => {
                  m.params.splice(i, 1);
                  this.changed();
                }}
              >${TRASH}</button>
            </div>
          `;
          }
        )}
      </div>
    `;
  }

  /** Predicates (keyed by their model) and params whose field has focus: their check waits until the user leaves it. */
  private editingXPath = new WeakSet<object>();

  private leftXPath(key: object): void {
    this.editingXPath.delete(key);
    this.requestUpdate();
  }

  /**
   * The host's judgment of a predicate or parameter value, once the user has left the field:
   * an error for what can't run, a warning for what runs only in some processors.
   */
  private xpathCheck(key: object, expr: string | undefined): { cls: string; message: TemplateResult | typeof nothing } {
    const problem = this.editingXPath.has(key) ? null : xpathProblem(expr ?? "");
    if (!problem) return { cls: "", message: nothing };
    return problem.level === "warning"
      ? { cls: "compat", message: html`<div class="field-warn">${problem.message}</div>` }
      : { cls: "invalid", message: html`<div class="field-error" role="alert">${problem.message}</div>` };
  }

  /** Renditions whose CSS field has focus: their errors wait until the user leaves it. */
  private editingCss = new WeakSet<object>();

  /** Why a rendition's CSS would break the ODD (a bare `&` or `<`), once the user has left the field. */
  private renditionError(r: { css: string }): string | undefined {
    return this.editingCss.has(r) ? undefined : validateXmlFragment(r.css);
  }

  private renditionsSection(limit: number): TemplateResult {
    const m = this.model;
    return html`
      <div class="section">
        <div class="section-head">
          <strong>Renditions</strong>
          ${m.renditions.length < limit
            ? html`<button
                class="icon"
                aria-label="Add rendition"
                @click=${() => {
                  m.renditions.push({ scope: undefined, css: "" });
                  this.changed();
                }}
              >${ADD}</button>`
            : nothing}
        </div>
        ${m.renditions.map(
          (r, i) => html`
            <div class="row rendition">
              ${this.select(
                "Scope",
                r.scope ?? "",
                ["", ...SCOPES],
                (v) => (r.scope = v || undefined),
                "scope"
              )}
              <label
                class="field grow ${this.renditionError(r) ? "invalid" : ""}"
                @focusin=${() => this.editingCss.add(r)}
                @focusout=${() => {
                  this.editingCss.delete(r);
                  this.requestUpdate();
                }}
              >
                <span>Rendition CSS</span>
                <oddity-cm-field
                  language="css"
                  .value=${r.css}
                  @cm-change=${(e: CustomEvent<string>) => {
                    r.css = e.detail;
                    this.changed();
                  }}
                ></oddity-cm-field>
                ${this.renditionError(r)
                  ? html`<div class="field-error" role="alert">${this.renditionError(r)}</div>`
                  : nothing}
              </label>
              <button
                class="icon"
                aria-label="Remove"
                @click=${() => {
                  m.renditions.splice(i, 1);
                  this.changed();
                }}
              >${TRASH}</button>
            </div>
          `
        )}
      </div>
    `;
  }

  private nestedModels(allowed: ModelType[]): TemplateResult {
    const m = this.model;
    const addModel = (type: ModelType) => {
      m.models.push(emptyModel(type));
      this.modelOpenState?.setOpen(this.specIndex, this.path, true);
      this.changed();
    };
    const clip = modelClipType();
    return html`
      <div
        class="section nested"
        @dragover=${(e: DragEvent) => onDragOverEnd(e, m.models, allowed)}
        @dragleave=${(e: DragEvent) => onDragLeave(e)}
        @drop=${(e: DragEvent) => {
          if (onDrop(e)) this.moved();
        }}
      >
        <div class="section-head">
          <strong>Nested models</strong>
          ${allowed.map(
            (type) => html`<button
              title="Add ${type}"
              @click=${() => addModel(type)}
            >+ ${ADD_LABELS[type]}</button>`
          )}
          ${clip && allowed.includes(clip)
            ? html`<button
                class="icon"
                aria-label="Paste ${clip}"
                @click=${() => {
                  const c = pasteModel();
                  if (c) {
                    m.models.push(c);
                    this.modelOpenState?.setOpen(this.specIndex, this.path, true);
                    this.changed();
                  }
                }}
              >${PASTE}</button>`
            : nothing}
        </div>
        ${m.models.map(
          (child, i) => html`
            <oddity-model-card
              .model=${child}
              .index=${i}
              .count=${m.models.length}
              .specIndex=${this.specIndex}
              .path=${[...this.path, i]}
              .modelOpenState=${this.modelOpenState}
              .siblingTypes=${allowed}
              @dragstart=${(e: DragEvent) => onDragStart(e, m.models, i)}
              @dragover=${(e: DragEvent) => onDragOver(e, m.models, i, allowed)}
              @dragleave=${(e: DragEvent) => onDragLeave(e)}
              @drop=${(e: DragEvent) => {
                if (onDrop(e)) this.moved();
              }}
              @dragend=${() => onDragEnd()}
              .onRemove=${(idx: number) => {
                m.models.splice(idx, 1);
                this.changed();
              }}
              .onPaste=${(idx: number) => {
                const c = pasteModel();
                if (c) {
                  m.models.splice(idx + 1, 0, c);
                  this.changed();
                }
              }}
            ></oddity-model-card>
          `
        )}
      </div>
    `;
  }

  // --- small field helpers -------------------------------------------------

  /** The rule's `<desc>`, edited as markup like the element's own description. */
  private descField(m: ModelNode): TemplateResult {
    const error = validateXmlFragment(m.desc ?? "");
    return html`
      <div class="field ${error ? "invalid" : ""}">
        <span>Description</span>
        <oddity-cm-field
          language="xml"
          .value=${m.desc ?? ""}
          @cm-change=${(e: CustomEvent<string>) => {
            m.desc = e.detail || undefined;
            this.changed();
          }}
        ></oddity-cm-field>
        ${error
          ? html`<div class="field-error" role="alert">${error}</div>`
          : nothing}
      </div>
    `;
  }

  /**
   * A parameter's name: any name goes, with the parameters the model's behaviour
   * is documented to take as suggestions (those not given yet).
   */
  private paramName(m: ModelNode, p: Param): TemplateResult {
    const id = `${this.listId}-${m.params.indexOf(p)}`;
    const taken = new Set(m.params.filter((q) => q !== p).map((q) => q.name));
    const known = [CONTENT_PARAM, ...(BEHAVIOUR_PARAMS[m.behaviour ?? ""] ?? [])].filter(([name]) => !taken.has(name));
    return html`
      <label class="field name">
        <span>Name</span>
        <input
          type="text"
          list=${id}
          .value=${p.name ?? ""}
          @input=${(e: Event) => {
            p.name = (e.target as HTMLInputElement).value;
            this.changed();
          }}
        />
        <datalist id=${id}>${known.map(([name, desc]) => html`<option value=${name}>${desc}</option>`)}</datalist>
      </label>
    `;
  }

  /** Unique per card: datalist ids live in the page's light DOM. */
  private readonly listId = `oddity-params-${++cardCount}`;

  private text(
    label: string,
    value: string,
    set: (v: string) => void,
    cls = ""
  ): TemplateResult {
    return html`
      <label class="field ${cls}">
        <span>${label}</span>
        <input
          type="text"
          .value=${value}
          @input=${(e: Event) => {
            set((e.target as HTMLInputElement).value);
            this.changed();
          }}
        />
      </label>
    `;
  }

  private select(
    label: string,
    value: string,
    options: string[],
    set: (v: string) => void,
    cls = ""
  ): TemplateResult {
    return html`
      <label class="field ${cls}">
        <span>${label}</span>
        <select
          @change=${(e: Event) => {
            set((e.target as HTMLSelectElement).value);
            this.changed();
          }}
        >
          ${options.map(
            (o) =>
              html`<option value=${o} ?selected=${value === o}>
                ${o || "(default)"}
              </option>`
          )}
        </select>
      </label>
    `;
  }
}

export function emptyModel(type: ModelType): ModelNode {
  return {
    type,
    behaviour: type === "model" ? "inline" : undefined,
    params: [],
    renditions: [],
    models: [],
  };
}

export function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

customElements.define("oddity-model-card", ModelCard);
