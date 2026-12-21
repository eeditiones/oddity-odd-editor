import { LitElement, html } from "lit";
import { EditorView, drawSelection, keymap, placeholder } from "@codemirror/view";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { xml } from "@codemirror/lang-xml";
import { css } from "@codemirror/lang-css";
import { xQuery } from "@codemirror/legacy-modes/mode/xquery";
import {
  syntaxHighlighting,
  bracketMatching,
  StreamLanguage,
} from "@codemirror/language";
import { highlightStyle } from "./theme.ts";
import { XML_COMMANDS, xmlCommands } from "./xmlCommands.ts";

/** Highlighting and commands for a field's language. */
function languageSupport(language: CmField["language"]): Extension {
  switch (language) {
    case "xml":
      return [xml(), xmlCommands()];
    case "css":
      return css();
    case "xquery":
      return StreamLanguage.define(xQuery);
    default:
      return [];
  }
}

/** Form fields look like the app's inputs and share the editor's syntax colours. */
const fieldTheme = EditorView.theme({
  "&": {
    color: "var(--oddity-fg)",
    backgroundColor: "var(--oddity-panel)",
    border: "1px solid var(--oddity-btn-line)",
    borderRadius: "6px",
    fontSize: "var(--oddity-size, 13px)",
  },
  ".cm-content": { fontFamily: "var(--oddity-editor-font, var(--oddity-mono))", caretColor: "var(--oddity-fg)", padding: "5px 0" },
  ".cm-line": { padding: "0 8px" },
  "&.cm-focused": { outline: "none", borderColor: "var(--oddity-accent)" },
  ".cm-cursor": { borderLeftColor: "var(--oddity-fg)" },
  ".cm-activeLine": { backgroundColor: "transparent" },
  // a hint such as TEI's description of an element: wrapped, greyed
  ".cm-placeholder": { color: "var(--oddity-faint)", fontStyle: "italic", whiteSpace: "normal", display: "inline" },
  ".cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, &.cm-focused .cm-selectionBackground": {
    backgroundColor: "color-mix(in srgb, var(--oddity-accent) 40%, transparent) !important",
  },
  ".cm-gutters": { backgroundColor: "transparent", color: "var(--oddity-faint)", border: "none" },
});

/**
 * A single-value CodeMirror field as a custom element. Set `value` and
 * `language` ("xml" | "css" | "xquery" | "text"); emits a `cm-change` event
 * (detail = string) on every edit. Used for predicate (XPath-ish), template,
 * rendition-CSS and parameter-value (XQuery) fields.
 */
export class CmField extends LitElement {
  static properties = {
    value: {},
    language: {},
    placeholder: {},
  };
  declare value: string;
  declare language: "xml" | "css" | "xquery" | "text";
  /** Shown greyed while the field is empty. */
  declare placeholder?: string;
  private placeholderConf = new Compartment();
  private view?: EditorView;
  private languageConf = new Compartment();
  /** Suppress cm-change while syncing the document from the value property. */
  private syncing = false;

  constructor() {
    super();
    this.value = "";
    this.language = "text";
  }

  render() {
    return html`<div class="cm-host"></div>`;
  }

  firstUpdated() {
    const host = this.renderRoot.querySelector(".cm-host") as HTMLElement;
    const extensions = [
      history(),
      drawSelection(),
      keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
      syntaxHighlighting(highlightStyle, { fallback: true }),
      bracketMatching(),
      EditorView.lineWrapping,
      fieldTheme,
      EditorView.updateListener.of((u) => {
        if (u.docChanged && !this.syncing) {
          this.value = u.state.doc.toString();
          this.dispatchEvent(
            new CustomEvent("cm-change", {
              detail: this.value,
              bubbles: true,
              composed: true,
            })
          );
        }
      }),
      this.languageConf.of(languageSupport(this.language)),
      this.placeholderConf.of(this.placeholder ? placeholder(this.placeholder) : []),
    ];
    this.view = new EditorView({
      parent: host,
      state: EditorState.create({ doc: this.value ?? "", extensions }),
    });
  }

  updated(changed: Map<string, unknown>) {
    if (changed.has("placeholder") && changed.get("placeholder") !== undefined && this.view) {
      this.view.dispatch({
        effects: this.placeholderConf.reconfigure(this.placeholder ? placeholder(this.placeholder) : []),
      });
    }
    // A rule's output can change from an XML format to a plain-text one
    if (changed.has("language") && changed.get("language") !== undefined && this.view) {
      this.view.dispatch({
        effects: this.languageConf.reconfigure(languageSupport(this.language)),
      });
    }
    if (changed.has("value") && this.view) {
      const current = this.view.state.doc.toString();
      // The ODD is re-read after each save and parsed values are trimmed; don't
      // wipe a trailing newline or space the user is in the middle of typing.
      const typing =
        this.view.hasFocus && current.trim() === (this.value ?? "").trim();
      const next = this.value ?? "";
      if (!typing && current !== next) {
        // Replace only the part that differs, so a rewrite made while typing
        // (e.g. `"` normalised to `''`) leaves the cursor where the user is:
        // inside the change it keeps its offset from the change's start.
        let start = 0;
        const max = Math.min(current.length, next.length);
        while (start < max && current[start] === next[start]) start++;
        let end = 0;
        while (end < max - start && current[current.length - 1 - end] === next[next.length - 1 - end]) end++;
        const oldTo = current.length - end, newTo = next.length - end;
        const cursor = this.view.state.selection.main.head;
        const anchor =
          cursor <= start ? cursor
          : cursor > oldTo ? cursor + next.length - current.length
          : Math.min(cursor, newTo);
        this.syncing = true;
        try {
          this.view.dispatch({
            changes: { from: start, to: oldTo, insert: next.slice(start, newTo) },
            ...(this.view.hasFocus ? { selection: { anchor } } : {}),
          });
        } finally {
          this.syncing = false;
        }
      }
    }
  }

  /** Insert text at the current cursor (used by the template toolbar). */
  insert(text: string) {
    if (!this.view) {
      return;
    }
    const { from, to } = this.view.state.selection.main;
    this.view.dispatch({
      changes: { from, to, insert: text },
      selection: { anchor: from + text.length },
    });
    this.view.focus();
  }

  /** Run one of the XML commands (used by the template toolbar). */
  run(command: keyof typeof XML_COMMANDS) {
    if (this.view) {
      // focus first: surrounding moves it on to the prompt for the name
      this.view.focus();
      XML_COMMANDS[command].run(this.view);
    }
  }
}

customElements.define("oddity-cm-field", CmField);
