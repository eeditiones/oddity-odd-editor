import { type ModelNode, type ModelType } from "../model/oddTypes.ts";

/**
 * Drag-and-drop for model lists with insertion-point semantics: the dragged
 * model is dropped into the gap *between* two cards (before or after the
 * hovered card, depending on which half the pointer is over) rather than onto a
 * card. A thin line marks the target gap.
 *
 * A model can move within its list, into another list (into a modelGrp or
 * modelSequence, or out of one) as long as that list accepts its type, but
 * never into itself. Hovering the "Nested models" section of a group, outside
 * its cards, appends to that group, so an empty group can take a model too.
 *
 * Events bubble from the innermost card outwards; the first list that accepts
 * the drag claims it and stops the event, so an outer card only takes over when
 * the inner list refuses (e.g. a modelGrp hovered over a modelSequence's child).
 *
 * A single drag is in flight at a time, so its state is kept at module scope.
 */
let dragList: ModelNode[] | null = null;
let dragIndex = -1;
let dropList: ModelNode[] | null = null;
let insertIndex = -1;
let indicator: HTMLElement | null = null;
/** The card being dragged, dimmed until the drag ends: the browser owns the cursor meanwhile. */
let dragEl: HTMLElement | null = null;

const MARKS = ["drop-before", "drop-after", "drop-into"];

export function onDragStart(
  e: DragEvent,
  list: ModelNode[],
  index: number
): void {
  // A nested card's drag bubbles up to the cards around it, which would claim
  // it for their own list: the innermost card starts the drag.
  e.stopPropagation();
  dragList = list;
  dragIndex = index;
  dragEl = e.currentTarget as HTMLElement;
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", String(index));
    // Only the card's head row: Chrome fades a tall drag image (an open
    // modelSequence or modelGrp with its nested cards) to near invisibility.
    const head = dragEl.querySelector<HTMLElement>(".model-head") ?? dragEl;
    const r = head.getBoundingClientRect();
    e.dataTransfer.setDragImage(head, e.clientX - r.left, e.clientY - r.top);
  }
  // after the browser has taken the drag image, which should not look dimmed
  const el = dragEl;
  requestAnimationFrame(() => { if (dragEl === el) el.classList.add("dragging"); });
}

/** Whether `list`, accepting `allowed` types, can take the model being dragged. */
function accepts(list: ModelNode[], allowed: ModelType[]): boolean {
  if (!dragList || dragIndex < 0) return false;
  const item = dragList[dragIndex];
  return allowed.includes(item.type) && !holds(item, list);
}

/** True when `list` is `item`'s own nested list or lies anywhere below it. */
function holds(item: ModelNode, list: ModelNode[]): boolean {
  return item.models === list || item.models.some((c) => holds(c, list));
}

function claim(e: DragEvent, list: ModelNode[], index: number, el: HTMLElement, mark: string): void {
  e.preventDefault();
  e.stopPropagation();
  if (e.dataTransfer) {
    e.dataTransfer.dropEffect = "move";
  }
  dropList = list;
  insertIndex = index;
  if (indicator && indicator !== el) clearMark(indicator);
  indicator = el;
  for (const m of MARKS) el.classList.toggle(m, m === mark);
}

/** Hovering the card at `index` of `list`, whose models may be of the `allowed` types. */
export function onDragOver(
  e: DragEvent,
  list: ModelNode[],
  index: number,
  allowed: ModelType[]
): void {
  if (!accepts(list, allowed)) return; // let an outer list take it
  const el = e.currentTarget as HTMLElement;
  const rect = el.getBoundingClientRect();
  const before = e.clientY < rect.top + rect.height / 2;
  claim(e, list, before ? index : index + 1, el, before ? "drop-before" : "drop-after");
}

/** Hovering a group's nested-models section outside its cards: append to `list`. */
export function onDragOverEnd(
  e: DragEvent,
  list: ModelNode[],
  allowed: ModelType[]
): void {
  if (!accepts(list, allowed)) return;
  claim(e, list, list.length, e.currentTarget as HTMLElement, "drop-into");
}

export function onDragLeave(e: DragEvent): void {
  clearMark(e.currentTarget as HTMLElement);
}

/**
 * Move the dragged model to the claimed gap. Returns true when the models
 * changed; the caller then persists and asks the editor to re-render every
 * card, since a move between lists changes two of them.
 */
export function onDrop(e: DragEvent): boolean {
  const from = dragList, to = dropList, fromIndex = dragIndex;
  let at = insertIndex;
  reset();
  if (!from || !to || fromIndex < 0 || at < 0) return false;
  e.preventDefault();
  e.stopPropagation();
  if (from === to) {
    // Account for the gap shifting down once the item is removed from above it.
    if (fromIndex < at) at--;
    if (at === fromIndex) return false; // dropped back into its own slot
  }
  // lets the panel note which cards are expanded while the models still sit where they were
  (e.currentTarget as HTMLElement | null)?.dispatchEvent(new CustomEvent("odd-before-move", { bubbles: true, composed: true }));
  const [item] = from.splice(fromIndex, 1);
  to.splice(at, 0, item);
  return true;
}

export function onDragEnd(): void {
  reset();
}

function clearMark(el: HTMLElement): void {
  el.classList.remove(...MARKS);
  if (indicator === el) {
    indicator = null;
  }
}

function reset(): void {
  if (indicator) {
    clearMark(indicator);
  }
  dragEl?.classList.remove("dragging");
  dragEl = null;
  dragList = null;
  dragIndex = -1;
  dropList = null;
  insertIndex = -1;
}
