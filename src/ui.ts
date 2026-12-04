const dlg = () => document.getElementById("dlg") as HTMLDialogElement;

/** Modal text prompt. Resolves to null when cancelled; empty string is a valid answer. */
export function askText(
    message: string,
    initial = "",
    validate?: (value: string) => string | null,
    multiline = false,
): Promise<string | null> {
    const input = () => document.getElementById(multiline ? "dlg-area" : "dlg-input") as HTMLInputElement;
    return new Promise((resolve) => {
        const d = dlg();
        const form = d.querySelector("form") as HTMLFormElement;
        const err = document.getElementById("dlg-err") as HTMLElement;
        (document.getElementById("dlg-msg") as HTMLElement).textContent = message;
        (document.getElementById("dlg-input") as HTMLElement).hidden = multiline;
        (document.getElementById("dlg-area") as HTMLElement).hidden = !multiline;
        err.textContent = "";
        input().value = initial;
        d.returnValue = "";

        const onSubmit = (e: Event) => {
            e.preventDefault();
            const problem = validate?.(input().value) ?? null;
            if (problem) {
                err.textContent = problem;
                return;
            }
            d.close("ok");
        };
        const onClose = () => {
            form.removeEventListener("submit", onSubmit);
            resolve(d.returnValue === "ok" ? input().value : null);
        };
        form.addEventListener("submit", onSubmit);
        d.addEventListener("close", onClose, { once: true });
        d.showModal();
        input().focus();
        input().select();
    });
}

/** Modal yes/no confirmation. Resolves to true only when the confirm button is pressed. */
export function confirmDialog(message: string, okLabel = "Delete"): Promise<boolean> {
    return new Promise((resolve) => {
        const d = document.getElementById("confirm-dlg") as HTMLDialogElement;
        (document.getElementById("confirm-msg") as HTMLElement).textContent = message;
        const ok = document.getElementById("confirm-ok") as HTMLButtonElement;
        ok.textContent = okLabel;
        d.returnValue = "";
        d.addEventListener("close", () => resolve(d.returnValue === "ok"), { once: true });
        d.showModal();
        ok.focus();
    });
}

export interface MenuItem {
    label: string;
    action: () => void;
}

export function showMenu(x: number, y: number, items: MenuItem[]): void {
    const menu = document.getElementById("ctx") as HTMLElement;
    menu.replaceChildren();
    for (const item of items) {
        const b = document.createElement("button");
        b.textContent = item.label;
        b.addEventListener("click", () => {
            hideMenu();
            item.action();
        });
        menu.appendChild(b);
    }
    menu.hidden = false;
    const r = menu.getBoundingClientRect();
    menu.style.left = `${Math.min(x, window.innerWidth - r.width - 4)}px`;
    menu.style.top = `${Math.min(y, window.innerHeight - r.height - 4)}px`;
}

export function hideMenu(): void {
    (document.getElementById("ctx") as HTMLElement).hidden = true;
}

window.addEventListener("pointerdown", (e) => {
    if (!(e.target as HTMLElement).closest("#ctx")) hideMenu();
});
window.addEventListener("keydown", (e) => e.key === "Escape" && hideMenu());
window.addEventListener("blur", hideMenu);
