// Demo: the form over an in-memory ODD, with the text shown beside it. The select
// switches between the sample and the test fixtures; edits are not saved anywhere.
import css from "../src/style.css";
import "../src/index.ts";
import type { OddEditor } from "../src/index.ts";

document.head.append(Object.assign(document.createElement("style"), { textContent: css }));

const editor = document.querySelector("oddity-editor") as OddEditor;
const out = document.querySelector("#text") as HTMLTextAreaElement;
const pick = document.querySelector("#odd") as HTMLSelectElement;

/** The ODDs to choose from, by file name: schemaSpec/@source finds its parent among them. */
const ODDS: Record<string, string> = {
  "sample.odd": "sample.odd",
  "serafin.odd": "../test/fixtures/serafin.odd",
  "tei_psalmy.odd": "../test/fixtures/tei_psalmy.odd",
  "teipublisher.odd": "../test/fixtures/teipublisher.odd",
};
const loaded = new Map<string, string>();
const load = async (name: string) => {
  if (!loaded.has(name)) loaded.set(name, await (await fetch(ODDS[name])).text());
  return loaded.get(name)!;
};
// parents are read synchronously, so fetch them all up front
await Promise.all(Object.keys(ODDS).map(load));

let text = "";

async function show(name: string) {
  text = loaded.get(name) ?? (await load(name));
  out.value = text;
  editor.open(
    {
      read: () => text,
      write: (t) => {
        text = t;
        out.value = t;
      },
      parent: (source) => loaded.get(source.replace(/^.*\//, "")),
      showSource: () => out.focus(),
      revealSource: ({ start, end }) => {
        out.focus();
        out.setSelectionRange(start, end);
        // roughly: lines wrap, so go by the share of the text before it
        out.scrollTop = Math.max(0, (out.scrollHeight * start) / text.length - out.clientHeight / 3);
      },
    },
    true,
  );
}

pick.append(...Object.keys(ODDS).map((name) => new Option(name, name)));
const initial = new URLSearchParams(location.search).get("odd");
if (initial && initial in ODDS) pick.value = initial;
pick.addEventListener("change", () => {
  history.replaceState(null, "", `?odd=${pick.value}`);
  void show(pick.value);
});
await show(pick.value);

out.addEventListener("change", () => {
  text = out.value;
  editor.reload();
});
