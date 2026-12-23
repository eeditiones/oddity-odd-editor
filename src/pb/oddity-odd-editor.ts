import { LitElement, html, nothing, type PropertyValues, type TemplateResult } from "lit";
import { unsafeHTML } from "lit/directives/unsafe-html.js";
import type { OddEditor, OddHost } from "../ui/odd-editor.ts";
import type { XPathProblem } from "../ui/hooks.ts";
import { SourceEditor } from "./source-editor.ts";
import { confirmDialog } from "./confirm.ts";
import "../ui/odd-editor.ts";
import { installTooltips } from "../ui/tooltip.ts";

interface OddInfo {
  name: string;
  label: string;
  path: string;
  canWrite: boolean;
}

interface PageReady {
  endpoint?: string;
  apiVersion?: string;
}

/**
 * The ODD editor for a TEI Publisher app. Loads the ODD as XML from the app's
 * `api/odd/{odd}` endpoint, edits it as text (form or source view) and PUTs the
 * whole document back, which recompiles it.
 *
 * Talks to pb-components only through DOM events (`pb-page-ready`, `pb-login`)
 * and the `pb-page` element, so it does not depend on their version.
 *
 * Renders to light DOM: the page needs `style.css` of this package (the
 * `tei-publisher.js` bundle injects it).
 *
 * @fires oddity-saved - after a successful save; detail: { odd, report }
 */
export class OddityOddEditor extends LitElement {
  static properties = {
    odd: { type: String, reflect: true },
    rootPath: { type: String, attribute: "root-path" },
    outputRoot: { type: String, attribute: "output-root" },
    outputPrefix: { type: String, attribute: "output-prefix" },
    endpoint: { type: String },
    view: { state: true },
    odds: { state: true },
    dirty: { state: true },
    busy: { state: true },
    loggedIn: { state: true },
    message: { state: true },
  };
  declare odd: string;
  declare rootPath: string;
  declare outputRoot: string;
  declare outputPrefix: string;
  /** Server endpoint; taken from `pb-page` when not set. */
  declare endpoint?: string;
  declare view: "form" | "source";
  declare odds: OddInfo[];
  declare dirty: boolean;
  declare busy: boolean;
  declare loggedIn: boolean;
  /** A toast in the corner; `report` is HTML from the server. */
  declare message?: { title: string; body?: string; report?: string; error?: boolean };

  /** The ODD as last loaded or edited: what save sends. */
  private text = "";
  private parentText?: string;
  private loadedOdd?: string;
  private ready = false;
  private source?: SourceEditor;

  constructor() {
    super();
    this.odd = "";
    this.rootPath = "";
    this.outputRoot = "";
    this.outputPrefix = "";
    this.view = "form";
    this.odds = [];
    this.dirty = false;
    this.busy = false;
    this.loggedIn = false;
  }

  createRenderRoot() {
    return this;
  }

  connectedCallback() {
    super.connectedCallback();
    document.addEventListener("pb-login", this.onLogin);
    window.addEventListener("beforeunload", this.onBeforeUnload);
    document.addEventListener("keydown", this.onKeydown);
    this.removeTooltips = installTooltips(this);
    this.whenPageReady((detail) => {
      this.endpoint ??= detail.endpoint ?? ".";
      this.ready = true;
      void this.loadList();
      void this.load();
    });
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this.removeTooltips?.();
    document.removeEventListener("pb-login", this.onLogin);
    window.removeEventListener("beforeunload", this.onBeforeUnload);
    document.removeEventListener("keydown", this.onKeydown);
    clearTimeout(this.toastTimer);
    this.source?.destroy();
    this.source = undefined;
  }

  protected updated(changed: PropertyValues<this>) {
    if (changed.has("odd") && this.ready && this.odd !== this.loadedOdd) void this.load();
  }

  /** pb-page signals once it knows the endpoint; it may have done so before this element was defined. */
  private whenPageReady(callback: (detail: PageReady) => void) {
    if (this.endpoint) {
      callback({ endpoint: this.endpoint });
      return;
    }
    const page = this.closest("pb-page") ?? document.querySelector("pb-page");
    if (!page) {
      callback({ endpoint: "." });
      return;
    }
    const p = page as Element & { _isReady?: boolean; endpoint?: string };
    if (p._isReady) {
      callback({ endpoint: p.endpoint });
      return;
    }
    document.addEventListener("pb-page-ready", (e) => callback((e as CustomEvent<PageReady>).detail ?? {}), { once: true });
  }

  private onLogin = (e: Event) => {
    const user = (e as CustomEvent<{ user?: string | null }>).detail?.user;
    const was = this.loggedIn;
    this.loggedIn = user != null;
    // write access depends on the user
    if (this.ready && was !== this.loggedIn) void this.loadList();
  };

  private onBeforeUnload = (e: BeforeUnloadEvent) => {
    if (!this.dirty) return;
    e.preventDefault();
    e.returnValue = "";
  };

  private onKeydown = (e: KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "s") {
      e.preventDefault();
      void this.save();
    }
  };

  private url(path: string, params: Record<string, string> = {}): string {
    const base = (this.endpoint ?? ".").replace(/\/$/, "");
    const query = new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString();
    return `${base}/${path}${query ? `?${query}` : ""}`;
  }

  private get canWrite(): boolean {
    const info = this.odds.find((o) => `${o.name}.odd` === this.odd);
    return info ? info.canWrite : this.loggedIn;
  }

  private async loadList() {
    try {
      const r = await fetch(this.url("api/odd"), { credentials: "include", headers: { Accept: "application/json" } });
      if (r.ok) this.odds = await r.json();
    } catch {
      // the list only feeds the switcher
    }
  }

  private async fetchOdd(name: string): Promise<string> {
    const r = await fetch(this.url(`api/odd/${encodeURIComponent(name)}`, { root: this.rootPath }), {
      credentials: "include",
      headers: { Accept: "application/xml" },
    });
    if (!r.ok) throw new Error(`${r.status} ${r.statusText}`);
    return r.text();
  }

  /** Load the ODD named in `odd`, and the ODD it is based on, which the form offers elements from. */
  async load() {
    if (!this.odd) return;
    this.busy = true;
    this.loadedOdd = this.odd;
    try {
      this.text = await this.fetchOdd(this.odd);
      const source = /<schemaSpec\b[^>]*\ssource\s*=\s*["']([^"']+)["']/.exec(this.text)?.[1];
      this.parentText = source && !/^https?:/.test(source) ? await this.fetchOdd(source).catch(() => undefined) : undefined;
      this.dirty = false;
      this.closeMessage();
      this.show(true);
    } catch (err) {
      this.showMessage({ title: "Error", body: `ODD ${this.odd} could not be loaded: ${String(err)}`, error: true });
    } finally {
      this.busy = false;
    }
  }

  private get form(): OddEditor | null {
    return this.querySelector("oddity-editor");
  }

  private host_: OddHost = {
    read: () => this.text,
    write: (text) => this.edited(text),
    parent: () => this.parentText,
    showSource: () => this.switchView("source"),
    revealSource: ({ start, end }) => void this.revealSource(start, end),
    checkXPath: (expr) => this.lint(expr),
  };

  /**
   * Have the server compile a predicate or parameter value as XQuery (api/lint), as
   * the ODD's generated code will. null when it compiles or the server can't tell.
   */
  private async lint(expr: string): Promise<XPathProblem | null> {
    const r = await fetch(this.url("api/lint"), {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({ code: expr }),
    });
    if (!r.ok) return null;
    const result = await r.json();
    if (result.status !== "fail") return null;
    // e.g. "error found while executing expression: org.exist.xquery.XPathException:
    // err:XPST0003 unexpected token: = [at line 2, column 7]": line and column are
    // those of the wrapper query the server compiles, not of the field
    const message = String(result.message ?? "")
      .replace(/^[\s\S]*?XPathException:\s*/, "")
      .replace(/\s*\[at line \d+, column \d+\]\s*$/, "")
      .trim();
    return { level: "error", message: `Invalid XQuery: ${message || "does not compile"}` };
  }

  private edited(text: string) {
    if (text === this.text) return;
    this.text = text;
    this.dirty = true;
  }

  /** Put the current text into the visible view. */
  private async show(fresh: boolean) {
    await this.updateComplete;
    if (this.view === "form") {
      this.form?.open(this.host_, fresh);
    } else {
      const parent = this.querySelector<HTMLElement>(".oddity-source");
      if (!parent) return;
      this.source ??= new SourceEditor(parent, (text) => this.edited(text));
      this.source.setValue(this.text);
    }
  }

  /** Switch to the source view with a part of the ODD selected. */
  private async revealSource(start: number, end: number) {
    this.switchView("source");
    await this.show(false);
    this.source?.reveal(start, end);
  }

  private switchView(view: "form" | "source") {
    if (view === this.view) return;
    this.form?.flush();
    this.view = view;
    void this.show(false);
  }

  private toastTimer?: number;
  private removeTooltips?: () => void;

  /**
   * Show a toast. One that reports success goes after a few seconds (not while the
   * pointer is on it); errors stay until closed.
   */
  private showMessage(message: OddityOddEditor["message"]) {
    clearTimeout(this.toastTimer);
    this.message = message;
    if (message && !message.error) this.hideLater();
  }

  private hideLater(delay = 5000) {
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => (this.message = undefined), delay);
  }

  private closeMessage() {
    clearTimeout(this.toastTimer);
    this.message = undefined;
  }

  async save() {
    if (!this.canWrite || this.busy) return;
    this.form?.flush();
    this.busy = true;
    try {
      const r = await fetch(
        this.url(`api/odd/${encodeURIComponent(this.odd)}`, {
          root: this.rootPath,
          "output-root": this.outputRoot,
          "output-prefix": this.outputPrefix,
        }),
        { method: "PUT", credentials: "include", headers: { "Content-Type": "text/plain;charset=utf-8", Accept: "application/json" }, body: this.text },
      );
      const data = await r.json().catch(() => ({}));
      if (!r.ok || data.status === "denied") {
        this.showMessage(data.report
          ? { title: "Not saved", report: data.report, error: true }
          : { title: "Not saved", body: data.description ?? `${r.status} ${r.statusText}`, error: true });
        return;
      }
      this.dirty = false;
      // the ODD is stored even when generating code for an output mode failed
      const failed = /list-group-item-danger/.test(data.report ?? "");
      this.showMessage({ title: failed ? `Saved ${this.odd}, but code generation failed` : `Saved ${this.odd}`, report: data.report ?? "", error: failed });
      this.dispatchEvent(new CustomEvent("oddity-saved", { detail: { odd: this.odd, report: data.report }, bubbles: true, composed: true }));
    } catch (err) {
      this.showMessage({ title: "Not saved", body: String(err), error: true });
    } finally {
      this.busy = false;
    }
  }

  private async reload() {
    this.form?.flush();
    if (this.dirty && !(await this.confirmDiscard("Reload", `Discard your changes to ${this.odd} and load it again?`))) return;
    void this.load();
  }

  private confirmDiscard(title: string, message: string): Promise<boolean> {
    return confirmDialog(this, title, message, "Discard changes", "Cancel");
  }


  private async selectOdd(e: Event) {
    const select = e.target as HTMLSelectElement;
    const next = select.value;
    this.form?.flush();
    if (this.dirty && !(await this.confirmDiscard("Switch ODD", `Discard your changes to ${this.odd} and open ${next}?`))) {
      select.value = this.odd;
      return;
    }
    this.odd = next;
    const url = new URL(location.href);
    url.searchParams.set("odd", next);
    history.pushState({}, "", url);
  }

  render(): TemplateResult {
    const known = this.odds.some((o) => `${o.name}.odd` === this.odd);
    return html`
      <div class="oddity-bar">
        ${this.odds.length
          ? html`<select class="oddity-odds" aria-label="ODD" @change=${this.selectOdd}>
              ${known ? nothing : html`<option value=${this.odd} selected>${this.odd}</option>`}
              ${this.odds.map((o) => html`<option value="${o.name}.odd" ?selected=${`${o.name}.odd` === this.odd}>${o.label.replace(/\s+/g, " ").trim()} (${o.name}.odd)</option>`)}
            </select>`
          : html`<span class="oddity-name">${this.odd}</span>`}
        ${this.dirty ? html`<span class="oddity-dirty" data-tip="Unsaved changes">●</span>` : nothing}
        <span class="spacer"></span>
        <div class="oddity-views" role="tablist">
          <button role="tab" aria-selected=${this.view === "form"} @click=${() => this.switchView("form")} data-tip="Switch to form-based editor" data-tip-place="top bottom">Form</button>
          <button role="tab" aria-selected=${this.view === "source"} @click=${() => this.switchView("source")} data-tip="Switch to source view" data-tip-place="top bottom">Source</button>
        </div>
        <button class="btn" @click=${this.reload} ?disabled=${this.busy} data-tip="Reload the ODD – reverts to latest saved version" data-tip-place="top bottom">Reload</button>
        <button class="btn primary" @click=${() => this.save()} ?disabled=${this.busy || !this.canWrite}
          data-tip=${this.canWrite ? "Save and recompile (Ctrl/⌘+Shift+S)" : "Log in with write access to save"} data-tip-place="top bottom">Save</button>
      </div>
      ${this.message
        ? html`<div class="oddity-toast ${this.message.error ? "error" : ""}" role=${this.message.error ? "alert" : "status"}
            @mouseenter=${() => clearTimeout(this.toastTimer)}
            @mouseleave=${() => { if (this.message && !this.message.error) this.hideLater(2000); }}>
            <div class="oddity-toast-head">
              <b>${this.message.title}</b>
              <button class="ibtn" aria-label="Close" @click=${this.closeMessage}>×</button>
            </div>
            ${this.message.body ? html`<div class="oddity-report">${this.message.body}</div>` : nothing}
            ${this.message.report ? html`<div class="oddity-report">${unsafeHTML(this.message.report)}</div>` : nothing}
          </div>`
        : nothing}
      <oddity-editor ?hidden=${this.view !== "form"}></oddity-editor>
      <div class="oddity-source" ?hidden=${this.view !== "source"}></div>
    `;
  }
}

customElements.define("oddity-odd-editor", OddityOddEditor);
