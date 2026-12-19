import { HighlightStyle } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";

/** Syntax colours, from the --oddity-* custom properties. */
export const highlightStyle = HighlightStyle.define([
  { tag: [t.tagName, t.angleBracket, t.typeName, t.className, t.keyword], color: "var(--oddity-tag)" },
  { tag: [t.attributeName, t.propertyName], color: "var(--oddity-attr)" },
  { tag: [t.string, t.attributeValue, t.number, t.color, t.unit], color: "var(--oddity-str)" },
  { tag: [t.comment, t.processingInstruction, t.meta], color: "var(--oddity-muted)", fontStyle: "italic" },
  { tag: [t.atom, t.bool, t.labelName], color: "var(--oddity-accent)" },
]);

/** Theme for a full-height source editor. */
export const sourceTheme = EditorView.theme({
  "&": { height: "100%", backgroundColor: "var(--oddity-panel)", color: "var(--oddity-fg)", fontSize: "var(--oddity-size, 13px)" },
  ".cm-scroller": { fontFamily: "var(--oddity-mono)", lineHeight: "1.6" },
  ".cm-gutters": { backgroundColor: "var(--oddity-panel)", color: "var(--oddity-muted)", border: "none" },
  ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "color-mix(in srgb, var(--oddity-accent) 10%, transparent)" },
  "&.cm-focused": { outline: "none" },
  ".cm-cursor": { borderLeftColor: "var(--oddity-fg)" },
  ".cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, &.cm-focused .cm-selectionBackground": {
    backgroundColor: "color-mix(in srgb, var(--oddity-accent) 40%, transparent) !important",
  },
  ".cm-tooltip": { backgroundColor: "var(--oddity-panel)", color: "var(--oddity-fg)", border: "1px solid var(--oddity-btn-line)" },
});
