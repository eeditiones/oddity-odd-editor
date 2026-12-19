// Self-contained bundle for TEI Publisher apps: <oddity-odd-editor> with its styles.
import css from "./style.css";
import "./pb/oddity-odd-editor.ts";

if (!document.querySelector("style[data-oddity]")) {
  const style = document.createElement("style");
  style.dataset.oddity = "";
  style.textContent = css;
  document.head.prepend(style);
}
