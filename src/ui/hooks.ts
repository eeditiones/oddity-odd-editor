// Host-supplied checks the form calls while rendering. Set by OddEditor.open().

/** What is wrong with an XPath expression, in the host's words. */
export interface XPathProblem {
  /** error: the expression can't run; warning: it runs only in some processors. */
  level: "error" | "warning";
  message: string;
}

/**
 * Check a predicate or parameter value. May answer at once or later (e.g. from a
 * server); null when the expression is fine or nobody can tell; undefined when the
 * checker is not ready yet, so the answer is not remembered and it is asked again.
 */
export type XPathChecker = (expr: string) => XPathProblem | null | undefined | Promise<XPathProblem | null>;

let checker: XPathChecker | undefined;
/** Answers so far; undefined while a check is under way. */
const results = new Map<string, XPathProblem | null | undefined>();
const listeners = new Set<() => void>();

export function setXPathChecker(fn: XPathChecker | undefined): void {
  if (fn === checker) return;
  checker = fn;
  results.clear();
}

/** Be told when a check that was under way has its answer, to render it. */
export function onXPathChecked(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** The problem with expr as far as known now; a pending check reports through onXPathChecked. */
export function xpathProblem(expr: string): XPathProblem | null {
  if (!checker || !expr.trim()) return null;
  if (results.has(expr)) return results.get(expr) ?? null;
  let answer: ReturnType<XPathChecker>;
  try {
    answer = checker(expr);
  } catch {
    answer = null;
  }
  if (answer === undefined) return null; // the checker can't tell yet: ask again next render
  if (!(answer instanceof Promise)) {
    results.set(expr, answer);
    return answer;
  }
  results.set(expr, undefined);
  const settle = (problem: XPathProblem | null) => {
    results.set(expr, problem);
    listeners.forEach((fn) => fn());
  };
  answer.then(settle, () => {
    // unknown, not wrong: ask again next time
    results.delete(expr);
  });
  return null;
}
