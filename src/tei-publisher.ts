// Self-contained bundle for TEI Publisher apps: <oddity-odd-editor> with its styles.
import editorCss from "./style.css";
import hostCss from "./pb/tei-publisher.css";
import "./pb/oddity-odd-editor.ts";

if (!document.querySelector("style[data-oddity]")) {
  const style = document.createElement("style");
  style.dataset.oddity = "";
  style.textContent = editorCss + "\n" + hostCss;
  document.head.prepend(style);
}
