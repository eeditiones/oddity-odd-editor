// Ask the user to confirm, in TEI Publisher's own dialog where the page has it.

interface PbMessage extends HTMLElement {
  confirm(title: string, message: string): Promise<unknown>;
  updateComplete?: Promise<unknown>;
}

const escape = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/**
 * Resolves true when the user confirms. Uses pb-components' `<pb-message>`, which
 * the app's theme styles, when it is defined; else a native `<dialog>`.
 * `host` is where the dialog element is placed. Title and message are plain text.
 */
export async function confirmDialog(host: HTMLElement, title: string, message: string, ok = "OK", cancel = "Cancel"): Promise<boolean> {
  if (customElements.get("pb-message")) {
    const dialog = document.createElement("pb-message") as PbMessage;
    host.append(dialog);
    try {
      await dialog.updateComplete;
      return await dialog.confirm(escape(title), escape(message)).then(() => true, () => false);
    } catch {
      // an older pb-message without a working confirm: use our own
    } finally {
      dialog.remove();
    }
  }
  return nativeConfirm(host, title, message, ok, cancel);
}

function nativeConfirm(host: HTMLElement, title: string, message: string, ok: string, cancel: string): Promise<boolean> {
  const dialog = document.createElement("dialog");
  dialog.className = "oddity-dialog";
  const h = Object.assign(document.createElement("h2"), { textContent: title });
  const p = Object.assign(document.createElement("p"), { textContent: message });
  const buttons = document.createElement("div");
  buttons.className = "oddity-dialog-buttons";
  const no = Object.assign(document.createElement("button"), { className: "btn", textContent: cancel, value: "cancel" });
  const yes = Object.assign(document.createElement("button"), { className: "btn primary", textContent: ok, value: "ok" });
  buttons.append(no, yes);
  const form = document.createElement("form");
  form.method = "dialog";
  form.append(h, p, buttons);
  dialog.append(form);
  host.append(dialog);
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => {
      resolve(dialog.returnValue === "ok");
      dialog.remove();
    });
    dialog.showModal();
    yes.focus();
  });
}
