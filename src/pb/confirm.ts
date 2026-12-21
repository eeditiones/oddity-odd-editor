// Ask the user to confirm, in the editor's own dialog (styled like its other dialogs).

/**
 * Resolves true when the user confirms. `host` is where the dialog element is
 * placed. Title and message are plain text.
 */
export function confirmDialog(host: HTMLElement, title: string, message: string, ok = "OK", cancel = "Cancel"): Promise<boolean> {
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
