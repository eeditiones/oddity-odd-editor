import type { ModelNode } from "../model/oddTypes.ts";

/** Dotted index path into a spec's model tree, e.g. [1, 0] → "1.0". */
export function modelPathKey(path: number[]): string {
  return path.join(".");
}

/**
 * Which model cards are expanded, keyed by elementSpec list index and model
 * path within that spec. Forgotten when another ODD is opened.
 */
export class ModelOpenState {
  private bySpec = new Map<number, Set<string>>();
  onChange?: () => void;

  isOpen(specIndex: number, path: number[]): boolean {
    return this.bySpec.get(specIndex)?.has(modelPathKey(path)) ?? false;
  }

  setOpen(specIndex: number, path: number[], open: boolean): void {
    const key = modelPathKey(path);
    let set = this.bySpec.get(specIndex);
    if (open) {
      if (!set) {
        set = new Set();
        this.bySpec.set(specIndex, set);
      }
      if (set.has(key)) {
        return;
      }
      set.add(key);
    } else if (!set || !set.delete(key)) {
      return;
    } else if (set.size === 0) {
      this.bySpec.delete(specIndex);
    }
    this.onChange?.();
  }

  toggle(specIndex: number, path: number[]): void {
    this.setOpen(specIndex, path, !this.isOpen(specIndex, path));
  }

  /** The expanded models of a spec as objects, which keep their identity through a move. */
  openModels(specIndex: number, models: ModelNode[]): Set<ModelNode> {
    const open = new Set<ModelNode>();
    const set = this.bySpec.get(specIndex);
    if (set) walk(models, [], (m, path) => { if (set.has(modelPathKey(path))) open.add(m); });
    return open;
  }

  /** After models moved, key the expanded ones by their new paths. */
  restoreOpen(specIndex: number, models: ModelNode[], open: Set<ModelNode>): void {
    const set = new Set<string>();
    walk(models, [], (m, path) => { if (open.has(m)) set.add(modelPathKey(path)); });
    if (set.size) this.bySpec.set(specIndex, set);
    else this.bySpec.delete(specIndex);
    this.onChange?.();
  }

  clear(): void {
    this.bySpec.clear();
  }

  /** Drop state for a deleted elementSpec and shift higher indices down. */
  removeSpec(specIndex: number): void {
    const next = new Map<number, Set<string>>();
    for (const [i, set] of this.bySpec) {
      if (i < specIndex) {
        next.set(i, set);
      } else if (i > specIndex) {
        next.set(i - 1, set);
      }
    }
    this.bySpec = next;
    this.onChange?.();
  }
}

function walk(models: ModelNode[], prefix: number[], fn: (m: ModelNode, path: number[]) => void): void {
  models.forEach((m, i) => {
    const path = [...prefix, i];
    fn(m, path);
    if (m.models?.length) walk(m.models, path, fn);
  });
}
