/**
 * Tooltips for the controls inside a root element, shown on hover or keyboard focus.
 *
 * Markup only, the same as OPM Studio's: an element with `data-tip` (and optionally
 * `data-tip-title`) gets one, and so does an icon button, from its `aria-label`.
 * `data-tip-place="left top"` puts it left of the element, or above it if there is no room
 * on the left, instead of beside the pointer.
 * A page that already shows such tooltips for the whole document sets `host-tips`
 * on <oddity-editor> or <oddity-odd-editor>; the editor then shows none of its own,
 * so there is one tooltip with one look.
 *
 * Accessibility (WAI-ARIA tooltip pattern, WCAG 1.4.13): role="tooltip", linked with
 * aria-describedby while a `data-tip` shows (an aria-label already names its control);
 * shown on keyboard focus but not on focus by click, nor while typing into a field;
 * Escape hides it; the pointer can move onto it. It is a manual popover, so it shows
 * above modal dialogs too and no parent's overflow clips it.
 */

const SOURCE = "[data-tip], button[aria-label]";
const SHOW_DELAY = 350;
const WARM_FOR = 600; // after one tooltip hides, the next shows at once
const HIDE_DELAY = 120;
const GAP = 6;
const CURSOR = 16; // room right of the pointer for the cursor itself

let nextId = 0;

type Side = "left" | "right" | "top" | "bottom";
/** The tooltip's [left, top] on each side of an element's box r, for a tooltip w × h. */
const SIDES: Record<Side, (r: DOMRect, w: number, h: number) => [number, number]> = {
  left: (r, w, h) => [r.left - GAP - w, r.top + r.height / 2 - h / 2],
  right: (r, _w, h) => [r.right + GAP, r.top + r.height / 2 - h / 2],
  top: (r, w, h) => [r.left + r.width / 2 - w / 2, r.top - GAP - h],
  bottom: (r, w) => [r.left + r.width / 2 - w / 2, r.bottom + GAP],
};

/** Show tooltips for the controls inside root, unless its page does. Returns a function that removes them. */
export function installTooltips(root: HTMLElement): () => void {
  if (root.hasAttribute("host-tips")) return () => {};
  const tip = document.createElement("div");
  tip.className = "oddity-tip";
  tip.id = `oddity-tip-${++nextId}`;
  tip.setAttribute("role", "tooltip");
  tip.popover = "manual";

  let target: HTMLElement | null = null;
  let showTimer = 0;
  let hideTimer = 0;
  let warmUntil = 0;
  let pointer: { x: number; y: number } | null = null; // where the pointer is, if it shows the tooltip

  const sourceOf = (node: EventTarget | null): HTMLElement | null => {
    const el = node instanceof Element ? node.closest<HTMLElement>(SOURCE) : null;
    return el && root.contains(el) && !tip.contains(el) ? el : null;
  };

  /**
   * Where the tooltip goes. data-tip-place lists sides of the element (left, right, top,
   * bottom) to try in order: the first with room wins, else the last, kept on screen.
   * Without it: shown by the pointer, right of it, centred on its height, so the pointer
   * can still move up and down (left of it, if there is no room); by focus, below the
   * element (above, if there is no room).
   */
  const place = (el: HTMLElement, at: { x: number; y: number } | null) => {
    const w = tip.offsetWidth, h = tip.offsetHeight;
    const clamp = (v: number, size: number, max: number) => Math.max(4, Math.min(v, max - size - 4));
    let left: number, top: number;
    const sides = (el.dataset.tipPlace ?? "").split(/\s+/).filter((p): p is Side => p in SIDES);
    if (!sides.length && at) {
      left = at.x + CURSOR + w <= innerWidth - 4 ? at.x + CURSOR : at.x - GAP - w;
      top = at.y - h / 2;
    } else {
      const r = el.getBoundingClientRect();
      const tries = (sides.length ? sides : (["bottom", "top"] as Side[])).map((side) => SIDES[side](r, w, h));
      [left, top] = tries.find(([x, y]) => x >= 4 && y >= 4 && x + w <= innerWidth - 4 && y + h <= innerHeight - 4) ?? tries[tries.length - 1];
    }
    tip.style.left = `${clamp(left, w, innerWidth)}px`;
    tip.style.top = `${clamp(top, h, innerHeight)}px`;
  };

  const hide = () => {
    clearTimeout(showTimer);
    clearTimeout(hideTimer);
    if (!target) return;
    const ids = (target.getAttribute("aria-describedby") ?? "").split(/\s+/).filter((id) => id && id !== tip.id);
    if (ids.length) target.setAttribute("aria-describedby", ids.join(" "));
    else target.removeAttribute("aria-describedby");
    target = null;
    warmUntil = Date.now() + WARM_FOR;
    if (tip.matches(":popover-open")) tip.hidePopover();
  };

  const open = (el: HTMLElement, at: { x: number; y: number } | null) => {
    const text = el.dataset.tip ?? el.getAttribute("aria-label");
    hide();
    if (!text?.trim() || !el.isConnected) return;
    const title = el.dataset.tipTitle;
    const body = document.createElement("span");
    body.textContent = text;
    if (title) {
      const head = document.createElement("strong");
      head.textContent = title;
      tip.replaceChildren(head, body);
    } else tip.replaceChildren(body);
    if (!tip.isConnected) root.append(tip);
    tip.showPopover();
    place(el, at);
    target = el;
    if (el.dataset.tip) el.setAttribute("aria-describedby", [el.getAttribute("aria-describedby"), tip.id].filter(Boolean).join(" "));
  };

  /** By keyboard focus at once and below the element; by pointer beside where it rests. */
  const show = (el: HTMLElement, byPointer: boolean) => {
    clearTimeout(hideTimer);
    if (el === target) return;
    clearTimeout(showTimer);
    if (!byPointer || target || Date.now() < warmUntil) open(el, byPointer ? pointer : null);
    else showTimer = window.setTimeout(() => open(el, pointer), SHOW_DELAY);
  };

  const hideSoon = () => {
    clearTimeout(showTimer);
    clearTimeout(hideTimer);
    if (target) hideTimer = window.setTimeout(hide, HIDE_DELAY);
  };

  const onMove = (e: PointerEvent) => { pointer = { x: e.clientX, y: e.clientY }; };
  const onOver = (e: PointerEvent) => {
    if (e.pointerType === "touch") return;
    onMove(e);
    if (e.target instanceof Node && tip.contains(e.target)) { clearTimeout(hideTimer); return; }
    const el = sourceOf(e.target);
    if (el) show(el, true);
    else hideSoon();
  };
  const onOut = (e: PointerEvent) => {
    const to = e.relatedTarget;
    if (to instanceof Node && tip.contains(to)) return;
    if (!sourceOf(to)) hideSoon();
  };
  const onFocusIn = (e: FocusEvent) => {
    const el = sourceOf(e.target);
    if (el && el === e.target && el.matches(":focus-visible") && !el.matches("input, textarea, select, [contenteditable]")) show(el, false);
    else hide();
  };
  const onFocusOut = () => { if (!target?.matches(":hover")) hide(); };
  const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") hide(); };

  root.addEventListener("pointerover", onOver);
  root.addEventListener("pointermove", onMove, { passive: true });
  root.addEventListener("pointerout", onOut);
  root.addEventListener("focusin", onFocusIn);
  root.addEventListener("focusout", onFocusOut);
  root.addEventListener("pointerdown", hide, true);
  document.addEventListener("keydown", onKey, true);
  document.addEventListener("scroll", hide, true);
  window.addEventListener("blur", hide);
  tip.addEventListener("pointerleave", hideSoon);

  return () => {
    hide();
    root.removeEventListener("pointerover", onOver);
    root.removeEventListener("pointermove", onMove);
    root.removeEventListener("pointerout", onOut);
    root.removeEventListener("focusin", onFocusIn);
    root.removeEventListener("focusout", onFocusOut);
    root.removeEventListener("pointerdown", hide, true);
    document.removeEventListener("keydown", onKey, true);
    document.removeEventListener("scroll", hide, true);
    window.removeEventListener("blur", hide);
    tip.remove();
  };
}
