import { EditorView, drawSelection, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers } from "@codemirror/view";
import { EditorState } from "@codemirror/state";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { bracketMatching, foldGutter, foldKeymap, indentOnInput, syntaxHighlighting } from "@codemirror/language";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { xml } from "@codemirror/lang-xml";
import { highlightStyle, sourceTheme } from "../ui/theme.ts";
import { xmlCommands } from "../ui/xmlCommands.ts";

/**
 * The ODD's XML source in a CodeMirror editor. It lives in a shadow root of
 * `parent`: CodeMirror adds its styles to the document's adoptedStyleSheets,
 * which other scripts on a TEI Publisher page may replace.
 */
export class SourceEditor {
  private view: EditorView;

  constructor(parent: HTMLElement, private onChange: (text: string) => void) {
    const root = parent.shadowRoot ?? parent.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = ":host { display: block; } .cm-editor { height: 100%; }";
    const host = document.createElement("div");
    host.style.height = "100%";
    root.replaceChildren(style, host);
    this.view = new EditorView({ parent: host, root, state: this.state("") });
  }

  private state(doc: string): EditorState {
    return EditorState.create({
      doc,
      extensions: [
        lineNumbers(), foldGutter(), highlightActiveLine(), highlightActiveLineGutter(),
        history(), drawSelection(), indentOnInput(), bracketMatching(), search(), highlightSelectionMatches(),
        keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, ...foldKeymap, indentWithTab]),
        xml(), xmlCommands(), syntaxHighlighting(highlightStyle), sourceTheme,
        EditorView.updateListener.of((u) => { if (u.docChanged) this.onChange(u.state.doc.toString()); }),
      ],
    });
  }

  /** Replace the text; not reported as an edit. */
  setValue(text: string): void {
    if (text !== this.view.state.doc.toString()) this.view.setState(this.state(text));
  }

  /** Select a range, scrolled into the middle of the view, and focus the editor. */
  reveal(start: number, end: number): void {
    const len = this.view.state.doc.length;
    const anchor = Math.min(start, len), head = Math.min(end, len);
    this.view.dispatch({
      selection: { anchor, head },
      effects: EditorView.scrollIntoView(anchor, { y: "center" }),
    });
    this.view.focus();
  }

  destroy(): void {
    this.view.destroy();
  }
}
