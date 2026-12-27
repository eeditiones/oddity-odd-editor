/**
 * Suggestions for the input fields inside a root element, in place of the browser's own list.
 *
 * Templates offer them with `<input list>` and `<datalist>`. The browser draws that list
 * itself: page styles don't reach it, and in some places, e.g. a VS Code webview, it gets
 * taller than the window. So a field is taken over when it receives the focus: its `list`
 * attribute is removed, which turns the browser's list off, and the options of its
 * `<datalist>` show in a list of our own. It is a manual popover, like the tooltips, so no
 * parent's overflow clips it.
 *
 * Keyboard and roles follow the WAI-ARIA combobox pattern: the arrow keys move through the
 * list while the focus stays in the field, Enter takes the highlighted entry, Escape closes.
 */

const MAX_HEIGHT = 280;
/** Space kept between the list, the field and the edges of the window. */
const GAP = 4;

let nextId = 0;

/** Show suggestions for the fields inside root. Returns a function that removes them. */
export function installSuggestions(root: HTMLElement): () => void {
  const popup = document.createElement("div");
  popup.className = "oddity-suggestions";
  popup.id = `oddity-suggestions-${++nextId}`;
  popup.setAttribute("role", "listbox");
  popup.popover = "manual";

  /** The id of the <datalist> for each field taken over. */
  const listIds = new WeakMap<HTMLInputElement, string>();
  /** The field for which the list is open. */
  let field: HTMLInputElement | undefined;
  /** Position of the highlighted entry, or -1. */
  let active = -1;
  /** True while an entry is written into the field, so that the list does not open again. */
  let choosing = false;

  /** The field, taken over if necessary, when the target of an event is one with suggestions. */
  const fieldOf = (target: EventTarget | null): HTMLInputElement | undefined => {
    if (!(target instanceof HTMLInputElement)) return undefined;
    // rendering may set the attribute again, with another id
    const id = target.getAttribute("list");
    if (id) {
      listIds.set(target, id);
      target.removeAttribute("list");
      target.autocomplete = "off";
      target.setAttribute("role", "combobox");
      target.setAttribute("aria-controls", popup.id);
      target.setAttribute("aria-expanded", "false");
    }
    return listIds.has(target) ? target : undefined;
  };

  const close = () => {
    field?.setAttribute("aria-expanded", "false");
    field?.removeAttribute("aria-activedescendant");
    field = undefined;
    active = -1;
    if (popup.matches(":popover-open")) popup.hidePopover();
  };

  /** Below the field, or above it if there is too little room below and more above. */
  const place = (input: HTMLInputElement) => {
    const box = input.getBoundingClientRect();
    const below = innerHeight - box.bottom - 2 * GAP, above = box.top - 2 * GAP;
    const up = below < Math.min(MAX_HEIGHT, popup.scrollHeight) && above > below;
    popup.style.maxHeight = `${Math.min(MAX_HEIGHT, up ? above : below)}px`;
    popup.style.minWidth = `${box.width}px`;
    popup.style.top = up ? "auto" : `${box.bottom + GAP}px`;
    popup.style.bottom = up ? `${innerHeight - box.top + GAP}px` : "auto";
    popup.style.left = `${Math.max(GAP, Math.min(box.left, innerWidth - popup.offsetWidth - GAP))}px`;
  };

  const entry = (option: HTMLOptionElement, i: number) => {
    const item = document.createElement("div");
    item.id = `${popup.id}-${i}`;
    item.setAttribute("role", "option");
    item.dataset.value = option.value;
    item.textContent = option.value;
    const description = option.textContent?.trim();
    if (description && description !== option.value) {
      const note = document.createElement("small");
      note.textContent = description;
      item.append(note);
    }
    return item;
  };

  /** Open the list with the options containing the filter, those beginning with it first. */
  const open = (input: HTMLInputElement, filter: string) => {
    close();
    const search = filter.trim().toLowerCase();
    const list = root.querySelector(`#${CSS.escape(listIds.get(input)!)}`);
    const found = [...(list?.querySelectorAll("option") ?? [])].filter((o) => o.value.toLowerCase().includes(search));
    const begins = (o: HTMLOptionElement) => o.value.toLowerCase().startsWith(search);
    const options = [...found.filter(begins), ...found.filter((o) => !begins(o))];
    if (!options.length || (options.length === 1 && options[0].value === filter)) return;
    popup.replaceChildren(...options.map(entry));
    if (!popup.isConnected) root.append(popup);
    field = input;
    input.setAttribute("aria-expanded", "true");
    popup.showPopover();
    place(input);
    popup.scrollTop = 0;
  };

  const highlight = (index: number) => {
    const count = popup.children.length;
    popup.children[active]?.removeAttribute("aria-selected");
    active = (index + count) % count;
    const item = popup.children[active];
    item.setAttribute("aria-selected", "true");
    item.scrollIntoView({ block: "nearest" });
    field?.setAttribute("aria-activedescendant", item.id);
  };

  /** Write an entry into the field, with the events the browser sends for its own list. */
  const choose = (item: HTMLElement) => {
    const input = field, value = item.dataset.value;
    close();
    if (!input || value === undefined) return;
    input.value = value;
    choosing = true;
    try {
      input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    } finally {
      choosing = false;
    }
  };

  const onFocusIn = (e: FocusEvent) => {
    fieldOf(e.target);
    if (e.target !== field) close();
  };
  const onClick = (e: MouseEvent) => {
    const item = e.target instanceof Element ? e.target.closest<HTMLElement>("[role=option]") : null;
    if (item && popup.contains(item)) return choose(item);
    const input = fieldOf(e.target);
    if (input && input !== field) open(input, "");
  };
  const onInput = (e: Event) => {
    const input = fieldOf(e.target);
    if (input && !choosing) open(input, input.value);
  };
  // Captured, so it runs before a field's own handler, for which Enter means "add"
  const onKey = (e: KeyboardEvent) => {
    const input = fieldOf(e.target);
    if (!input || e.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!field) open(input, "");
      if (field) highlight(e.key === "ArrowDown" ? active + 1 : active < 0 ? -1 : active - 1);
    } else if (e.key === "Enter" && field && active >= 0) {
      choose(popup.children[active] as HTMLElement);
    } else if (e.key === "Escape" && field) {
      close();
    } else {
      if (e.key === "Enter") close();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  };
  // The field may move away from the list when the form scrolls
  const onScroll = (e: Event) => { if (e.target !== popup && e.target !== field) close(); };

  root.addEventListener("focusin", onFocusIn);
  root.addEventListener("focusout", close);
  root.addEventListener("click", onClick);
  root.addEventListener("input", onInput);
  root.addEventListener("keydown", onKey, true);
  document.addEventListener("scroll", onScroll, true);
  window.addEventListener("resize", close);
  window.addEventListener("blur", close);
  // Keep the focus in the field while the list is used with the mouse
  popup.addEventListener("mousedown", (e) => e.preventDefault());

  return () => {
    close();
    root.removeEventListener("focusin", onFocusIn);
    root.removeEventListener("focusout", close);
    root.removeEventListener("click", onClick);
    root.removeEventListener("input", onInput);
    root.removeEventListener("keydown", onKey, true);
    document.removeEventListener("scroll", onScroll, true);
    window.removeEventListener("resize", close);
    window.removeEventListener("blur", close);
    popup.remove();
  };
}
