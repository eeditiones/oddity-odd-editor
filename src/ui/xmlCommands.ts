// ── XML editing commands: surround with, select, split and remove an element
// Shared by the source editor and the ODD editor's template fields. Each
// command has a shortcut and an entry in the editor's context menu.
import { EditorSelection, Facet, Prec, StateEffect, StateField, type EditorState, type Extension, type SelectionRange } from '@codemirror/state';
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import type { SyntaxNode } from '@lezer/common';
import { toggleComment } from '@codemirror/commands';
import { EditorView, keymap, showPanel, type Command, type Panel } from '@codemirror/view';
import {
  removeElementTags, selectElement as select, splitElement as split, surroundWithElement as wrap, type ElementEdit,
} from '@teipublisher/oddity-language-server/edit';
import { el } from './dom.ts';

const isMac = /Mac|iP(hone|ad)/.test(navigator.platform);

/** A CodeMirror key name as the user sees it, e.g. Mod-Shift-e → ⇧⌘E or Ctrl+Shift+E. */
export const keyLabel = (key: string): string => {
  const parts = key.split('-'), name = parts.pop()!;
  const last = name.length === 1 ? name.toUpperCase() : isMac && name === 'Enter' ? '↩' : name;
  if (isMac) return parts.map(p => ({ Mod: '⌘', Shift: '⇧', Alt: '⌥', Ctrl: '⌃' })[p] ?? p).sort((a, b) => '⌃⌥⇧⌘'.indexOf(a) - '⌃⌥⇧⌘'.indexOf(b)).join('') + last;
  return [...parts.map(p => (p === 'Mod' ? 'Ctrl' : p)), last].join('+');
};

/** Run an element edit of oddity-language-server on every selection. */
function byRange(view: EditorView, edit: (text: string, range: SelectionRange) => ElementEdit | null): void {
  const text = view.state.doc.toString();
  view.dispatch(view.state.changeByRange(range => {
    const e = edit(text, range);
    return e ? { changes: e.changes, range: EditorSelection.range(e.selection.anchor, e.selection.head) } : { range };
  }), { scrollIntoView: true });
}

/** Select the element around the cursor; again for its parent. */
export const selectElement: Command = view => {
  byRange(view, (text, r) => select(text, r.from, r.to));
  return true;
};

/** Remove the tags of the element around the cursor, keeping its content selected. */
export const removeElement: Command = view => {
  if (view.state.readOnly) return false;
  byRange(view, (text, r) => removeElementTags(text, r.from, r.to));
  return true;
};

/**
 * Split the element around the cursor in two at the cursor: its end tag, then
 * its start tag again, with the same attributes but for an id, which has to stay unique.
 */
export const splitElement: Command = view => {
  if (view.state.readOnly) return false;
  byRange(view, (text, r) => split(text, r.head));
  return true;
};

/** Wrap each selection in an element named `tag`, keeping the text selected. */
function surround(view: EditorView, tag: string): void {
  byRange(view, (_, r) => wrap(r.from, r.to, tag));
}

// The element name is asked for in a panel below the text, not with window.prompt
const togglePrompt = StateEffect.define<boolean>();
const promptState = StateField.define<boolean>({
  create: () => false,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(togglePrompt)) value = e.value;
    return value;
  },
  provide: f => showPanel.from(f, on => (on ? createPrompt : null)),
});

/** An element the schema allows at some point, with its short description. */
export interface AllowedElement { name: string; detail?: string }

/**
 * The elements allowed at a position, for an editor that knows its schema to
 * provide; null when it cannot tell, and the name is then typed freely.
 */
export const allowedElements = Facet.define<(state: EditorState, pos: number) => Promise<AllowedElement[] | null>>();

function createPrompt(view: EditorView): Panel {
  const input = el('input', { type: 'text', placeholder: 'Element name, with attributes if you like (Enter to confirm, Esc to cancel)' });
  input.setAttribute('aria-label', 'Surround with element');
  const list = el('ul', { className: 'cm-element-list', hidden: true });
  list.setAttribute('role', 'listbox');
  // null while unknown or without a schema: any name goes
  let allowed: AllowedElement[] | null = null, shown: AllowedElement[] = [], active = 0;

  const close = () => { if (view.state.field(promptState, false)) view.dispatch({ effects: togglePrompt.of(false) }); };
  const typedName = () => input.value.trim().split(/\s/)[0];

  function render(): void {
    if (!allowed) return;
    const typed = typedName().toLowerCase();
    // names starting with what is typed first, then those containing it
    shown = [...allowed.filter(a => a.name.toLowerCase().startsWith(typed)), ...allowed.filter(a => !a.name.toLowerCase().startsWith(typed) && a.name.toLowerCase().includes(typed))];
    active = Math.max(0, Math.min(active, shown.length - 1));
    list.replaceChildren(...(shown.length ? shown.map((a, i) => {
      const li = el('li', { onmousedown: e => { e.preventDefault(); choose(a.name); } });
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', String(i === active));
      li.append(el('span', { className: 'nm', textContent: a.name }), el('span', { className: 'dt', textContent: a.detail ?? '' }));
      return li;
    }) : [el('li', { className: 'none', textContent: allowed.length ? 'No allowed element matches' : 'The schema allows no element here' })]));
    list.hidden = false;
    list.children[active]?.scrollIntoView({ block: 'nearest' });
  }

  /** Wrap in `name`, keeping any attributes typed after the name. */
  function choose(name: string): void {
    const rest = input.value.trim().slice(typedName().length);
    close();
    surround(view, name + rest);
    view.focus();
  }

  input.addEventListener('input', () => { active = 0; render(); });
  input.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); close(); view.focus(); }
    else if (allowed && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      if (shown.length) active = (active + (e.key === 'ArrowDown' ? 1 : shown.length - 1)) % shown.length;
      render();
    } else if (allowed && e.key === 'Tab' && shown[active]) {
      // complete the name, to go on with attributes
      e.preventDefault();
      input.value = shown[active].name + ' ' + input.value.trim().slice(typedName().length).trimStart();
      render();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const name = typedName();
      // with a schema, only an element it allows: the one typed in full, else the one highlighted
      if (!allowed) { if (name) choose(name); }
      else if (allowed.some(a => a.name === name)) choose(name);
      else if (shown[active]) choose(shown[active].name);
    }
  });
  input.addEventListener('blur', close);

  const lookup = view.state.facet(allowedElements)[0];
  lookup?.(view.state, view.state.selection.main.from).then(found => {
    if (!found || !input.isConnected) return;
    allowed = [...found].sort((a, b) => a.name.localeCompare(b.name));
    input.placeholder = 'Element allowed here (↑↓ to choose, Tab to add attributes, Enter to confirm, Esc to cancel)';
    render();
  }, () => {});

  const dom = el('div', { className: 'cm-input-panel' });
  dom.append(list, input);
  return { top: false, dom, mount: () => input.focus() };
}

/** Ask for an element name and wrap the selection in it. */
export const surroundWithElement: Command = view => {
  if (view.state.readOnly) return false;
  view.dispatch({ effects: togglePrompt.of(!view.state.field(promptState, false)) });
  return true;
};

export interface Entry { label: string; key?: string; run: (view: EditorView) => unknown }

/** More entries for the context menu, below the editing commands, from the editor showing the text. */
export const menuEntries = Facet.define<Entry[], Entry[]>({ combine: v => v.flat() });

export const XML_COMMANDS = {
  surround: { label: 'Surround with element…', key: 'Mod-e', run: surroundWithElement },
  select: { label: 'Select element', key: 'Mod-Shift-e', run: selectElement },
  split: { label: 'Split element', key: 'Mod-Shift-Enter', run: splitElement },
  remove: { label: 'Remove element tags', key: 'Mod-Shift-x', run: removeElement },
  comment: { label: 'Comment in/out', key: 'Mod-/', run: toggleComment },
} satisfies Record<string, Entry>;

const tagName = (state: EditorState, element: SyntaxNode): string | null => {
  const name = (element.getChild('OpenTag') ?? element.getChild('SelfClosingTag'))?.getChild('TagName');
  return name ? state.sliceDoc(name.from, name.to) : null;
};

/**
 * The XPath of the element (or attribute) at pos, e.g. /TEI/text/body/div[2]/p/@rend:
 * names as written, with a position only where the parent has more than one element of that name.
 */
export function xpathAt(state: EditorState, pos: number): string | null {
  const tree = ensureSyntaxTree(state, state.doc.length, 2000) ?? syntaxTree(state);
  let node: SyntaxNode | null = tree.resolveInner(pos, 1);
  const steps: string[] = [];
  for (let n: SyntaxNode | null = node; n; n = n.parent) {
    if (n.name === 'Attribute') {
      const name = n.getChild('AttributeName');
      if (name) steps.push('@' + state.sliceDoc(name.from, name.to));
      break;
    }
    if (n.name === 'Element') break;
  }
  for (; node; node = node.parent) {
    if (node.name !== 'Element') continue;
    const name = tagName(state, node);
    if (!name) continue;
    let index = 0, count = 0;
    for (let c = node.parent?.firstChild ?? null; c; c = c.nextSibling) {
      if (c.name !== 'Element' || tagName(state, c) !== name) continue;
      count++;
      if (c.from === node.from) index = count;
    }
    steps.push(count > 1 ? `${name}[${index}]` : name);
  }
  return steps.length && !steps[steps.length - 1].startsWith('@') ? '/' + steps.reverse().join('/') : null;
}

const clipboard: Entry[] = [
  { label: 'Cut', key: 'Mod-x', run: v => {
    const { from, to } = v.state.selection.main;
    if (from === to) return;
    void navigator.clipboard.writeText(v.state.sliceDoc(from, to));
    v.dispatch({ changes: { from, to }, userEvent: 'delete.cut' });
  } },
  { label: 'Copy', key: 'Mod-c', run: v => { const { from, to } = v.state.selection.main; void navigator.clipboard.writeText(v.state.sliceDoc(from, to)); } },
  { label: 'Copy XPath', run: v => { const path = xpathAt(v.state, v.state.selection.main.head); if (path) void navigator.clipboard.writeText(path); } },
  { label: 'Paste', key: 'Mod-v', run: async v => {
    const text = await navigator.clipboard.readText().catch(() => null);
    if (text !== null) v.dispatch(v.state.replaceSelection(text), { userEvent: 'input.paste', scrollIntoView: true });
  } },
];

let menu: HTMLElement | null = null;
const closeMenu = () => { menu?.remove(); menu = null; };

/** A menu of entries in groups, at x, y (viewport coordinates). */
function openMenu(view: EditorView, x: number, y: number, groups: Entry[][]): void {
  closeMenu();
  const item = ({ label, key, run }: Entry) => {
    const b = el('button', { onclick: () => { closeMenu(); view.focus(); void run(view); } });
    b.setAttribute('role', 'menuitem');
    b.append(el('span', { className: 'nm', textContent: label }), el('span', { className: 'key', textContent: key ? keyLabel(key) : '' }));
    return b;
  };
  menu = el('div', { className: 'oddity-menu' });
  menu.setAttribute('role', 'menu');
  groups.filter(g => g.length).forEach((g, i) => menu!.append(...(i ? [el('hr')] : []), ...g.map(item)));
  menu.addEventListener('keydown', e => {
    const items = [...menu!.querySelectorAll('button')], i = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape') { e.preventDefault(); closeMenu(); view.focus(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length].focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
    else if (e.key === 'Tab') closeMenu();
  });
  document.body.append(menu);
  menu.style.left = Math.max(8, Math.min(x, innerWidth - menu.offsetWidth - 8)) + 'px';
  menu.style.top = Math.max(8, y + menu.offsetHeight > innerHeight - 8 ? y - menu.offsetHeight : y) + 'px';
  menu.querySelector('button')!.focus();
}

/** Offer a choice of entries in a menu at the cursor. */
export function showMenu(view: EditorView, entries: Entry[]): void {
  const at = view.coordsAtPos(view.state.selection.main.head);
  openMenu(view, at?.left ?? innerWidth / 2, at?.bottom ?? innerHeight / 2, [entries]);
}

document.addEventListener('pointerdown', e => { if (menu && !menu.contains(e.target as Node)) closeMenu(); }, true);
addEventListener('blur', closeMenu);

const contextMenu = EditorView.domEventHandlers({
  contextmenu(e, view) {
    // Shift + right click still opens the browser's own menu
    if (e.shiftKey) return false;
    e.preventDefault();
    // a click outside the selection moves the cursor there, as in other editors
    const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
    if (pos !== null && !view.state.selection.ranges.some(r => r.from <= pos && pos <= r.to)) {
      view.dispatch({ selection: { anchor: pos } });
    }
    openMenu(view, e.clientX, e.clientY, [Object.values(XML_COMMANDS), clipboard, view.state.facet(menuEntries)]);
    return true;
  },
});

const panelTheme = EditorView.theme({
  '.cm-panels': { backgroundColor: 'var(--oddity-panel)', color: 'var(--oddity-fg)' },
  '.cm-panels-bottom': { borderTop: '1px solid var(--oddity-line-2)' },
  '.cm-input-panel': { padding: '4px 6px' },
  '.cm-input-panel input': {
    width: '100%', boxSizing: 'border-box', height: '26px', padding: '0 6px',
    color: 'var(--oddity-fg)', backgroundColor: 'var(--oddity-panel)', border: '1px solid var(--oddity-btn-line)', borderRadius: '4px', fontFamily: 'var(--oddity-mono)',
  },
  '.cm-element-list': { listStyle: 'none', margin: '0 0 4px', padding: '0', maxHeight: '13.5em', overflowY: 'auto', fontFamily: 'var(--oddity-sans)', fontSize: '12px' },
  '.cm-element-list li': { display: 'flex', gap: '10px', padding: '3px 6px', borderRadius: '4px', cursor: 'pointer' },
  '.cm-element-list li[aria-selected=true]': { backgroundColor: 'color-mix(in srgb, var(--oddity-accent) 18%, transparent)' },
  '.cm-element-list li.none': { color: 'var(--oddity-muted)', cursor: 'default' },
  '.cm-element-list .nm': { fontFamily: 'var(--oddity-mono)', flex: 'none' },
  '.cm-element-list .dt': { color: 'var(--oddity-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
});

/** The XML commands, their shortcuts and the context menu, for an editor showing XML. */
export const xmlCommands = (): Extension => [
  promptState, panelTheme, contextMenu,
  Prec.high(keymap.of(Object.values(XML_COMMANDS).map(({ key, run }) => ({ key, run, preventDefault: true })))),
];
