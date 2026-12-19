// Demo: the form over an in-memory ODD, with the text shown beside it.
import css from "../src/style.css";
import "../src/index.ts";
import type { OddEditor } from "../src/index.ts";

document.head.append(Object.assign(document.createElement("style"), { textContent: css }));

const editor = document.querySelector("oddity-editor") as OddEditor;
const out = document.querySelector("#text") as HTMLTextAreaElement;
let text = await (await fetch("sample.odd")).text();
out.value = text;

editor.open(
  {
    read: () => text,
    write: (t) => {
      text = t;
      out.value = t;
    },
    parent: () => undefined,
    showSource: () => out.focus(),
  },
  true,
);

out.addEventListener("change", () => {
  text = out.value;
  editor.reload();
});
