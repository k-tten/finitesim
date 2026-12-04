export class ModalManager {
    static get dialog() {
        return document.getElementById("dlg") as HTMLDialogElement;
    }

    /** Modal text prompt. Resolves to null when cancelled; empty string is a valid answer. */
    static askText(
        message: string,
        initial = "",
        validate?: (value: string) => string | null,
        multiline = false,
    ): Promise<string | null> {
        const input = () => document.getElementById(multiline ? "dlg-area" : "dlg-input") as HTMLInputElement;

        return new Promise((resolve) => {
            const dialog = this.dialog;
            const form = dialog.querySelector("form") as HTMLFormElement;
            const error = document.getElementById("dlg-err") as HTMLElement;

            (document.getElementById("dlg-msg") as HTMLElement).textContent = message;
            (document.getElementById("dlg-input") as HTMLElement).hidden = multiline;
            (document.getElementById("dlg-area") as HTMLElement).hidden = !multiline;

            error.textContent = "";

            input().value = initial;

            dialog.returnValue = "";

            const onSubmit = (e: Event) => {
                e.preventDefault();

                const problem = validate?.(input().value) ?? null;

                if (problem) {
                    error.textContent = problem;

                    return;
                }

                dialog.close("ok");
            };

            const onClose = () => {
                form.removeEventListener("submit", onSubmit);

                resolve(dialog.returnValue === "ok" ? input().value : null);
            };

            form.addEventListener("submit", onSubmit);

            dialog.addEventListener("close", onClose, { once: true });

            dialog.showModal();

            input().focus();
            input().select();
        });
    }

    /** Modal yes/no confirmation. Resolves to true only when the confirm button is pressed. */
    static confirm(message: string, okLabel = "Delete"): Promise<boolean> {
        return new Promise((resolve) => {
            const dialog = document.getElementById("confirm-dlg") as HTMLDialogElement;
            const ok = document.getElementById("confirm-ok") as HTMLButtonElement;

            (document.getElementById("confirm-msg") as HTMLElement).textContent = message;

            ok.textContent = okLabel;

            dialog.returnValue = "";

            dialog.addEventListener("close", () => resolve(dialog.returnValue === "ok"), { once: true });

            dialog.showModal();

            ok.focus();
        });
    }
}
