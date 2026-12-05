import { EPSILON, type DfaConstructionStep, type DfaMinimizationStep } from "../automaton/model";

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
        showEpsilon = multiline,
    ): Promise<string | null> {
        const input = () =>
            document.getElementById(multiline ? "dlg-area" : "dlg-input") as HTMLInputElement | HTMLTextAreaElement;

        return new Promise((resolve) => {
            const dialog = this.dialog;
            const form = dialog.querySelector("form") as HTMLFormElement;
            const error = document.getElementById("dlg-err") as HTMLElement;
            const epsilon = document.getElementById("dlg-epsilon") as HTMLButtonElement;
            const area = document.getElementById("dlg-area") as HTMLTextAreaElement;

            (document.getElementById("dlg-msg") as HTMLElement).textContent = message;
            (document.getElementById("dlg-input") as HTMLElement).hidden = multiline;
            area.hidden = !multiline;
            epsilon.hidden = !showEpsilon;

            error.textContent = "";

            input().value = initial;
            epsilon.onclick = () => {
                const target = input();
                const start = target.selectionStart ?? target.value.length;
                const end = target.selectionEnd ?? start;
                target.setRangeText(EPSILON, start, end, "end");
                target.focus();
            };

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
        return this.#askConfirm(message, okLabel, "Cancel", true).then((answer) => answer === true);
    }

    static choose(message: string, yesLabel: string, noLabel: string): Promise<boolean | null> {
        return this.#askConfirm(message, yesLabel, noLabel, false);
    }

    static chooseWithCancel(
        message: string,
        yesLabel: string,
        noLabel: string,
        cancelLabel = "Cancel",
    ): Promise<boolean | null> {
        return this.#askConfirm(message, yesLabel, noLabel, false, cancelLabel);
    }

    static #askConfirm(
        message: string,
        yesLabel: string,
        noLabel: string,
        danger: boolean,
        extraCancelLabel?: string,
    ): Promise<boolean | null> {
        return new Promise((resolve) => {
            const dialog = document.getElementById("confirm-dlg") as HTMLDialogElement;
            const ok = document.getElementById("confirm-ok") as HTMLButtonElement;
            const cancel = document.getElementById("confirm-cancel") as HTMLButtonElement;
            const extraCancel = document.getElementById("confirm-extra-cancel") as HTMLButtonElement;
            const form = dialog.querySelector("form") as HTMLFormElement;

            (document.getElementById("confirm-msg") as HTMLElement).textContent = message;
            ok.textContent = yesLabel;
            ok.classList.toggle("danger", danger);
            cancel.textContent = noLabel;
            extraCancel.hidden = extraCancelLabel === undefined;
            if (extraCancelLabel !== undefined) extraCancel.textContent = extraCancelLabel;

            dialog.returnValue = "";

            let answer: boolean | null = null;
            const onSubmit = (event: Event) => {
                event.preventDefault();
                answer = true;
                dialog.close("ok");
            };
            const onCancel = () => {
                answer = false;
                dialog.close("");
            };
            const onExtraCancel = () => {
                answer = null;
                dialog.close("");
            };
            const onClose = () => {
                form.removeEventListener("submit", onSubmit);
                cancel.removeEventListener("click", onCancel);
                extraCancel.removeEventListener("click", onExtraCancel);
                resolve(answer);
            };

            form.addEventListener("submit", onSubmit);
            cancel.addEventListener("click", onCancel);
            if (extraCancelLabel !== undefined) extraCancel.addEventListener("click", onExtraCancel);
            dialog.addEventListener("close", onClose, { once: true });

            dialog.showModal();

            ok.focus();
        });
    }

    static showDfaSteps(steps: DfaConstructionStep[]): Promise<boolean> {
        return new Promise((resolve) => {
            const dialog = document.getElementById("dfa-steps-dialog") as HTMLDialogElement;
            const form = dialog.querySelector("form") as HTMLFormElement;
            const list = document.getElementById("dfa-steps") as HTMLElement;
            const cancel = document.getElementById("dfa-steps-cancel") as HTMLButtonElement;
            const confirm = document.getElementById("dfa-steps-confirm") as HTMLButtonElement;

            list.replaceChildren();

            if (steps.length === 0) {
                list.textContent = "There is no start state, so no subsets are generated.";
            } else {
                for (const step of steps) {
                    const section = document.createElement("section");
                    const heading = document.createElement("h3");
                    heading.textContent =
                        `${step.state} = {${step.subset.join(", ")}}` + (step.accepting ? " (accepting)" : "");
                    section.appendChild(heading);

                    const transitions = document.createElement("ul");
                    for (const transition of step.transitions) {
                        const item = document.createElement("li");
                        item.textContent =
                            `${transition.symbol}: ` +
                            (transition.target === null
                                ? "∅ (no transition)"
                                : `${transition.target} = {${transition.subset.join(", ")}}`);
                        transitions.appendChild(item);
                    }
                    section.appendChild(transitions);
                    list.appendChild(section);
                }
            }

            dialog.returnValue = "";
            const onSubmit = (event: Event) => {
                event.preventDefault();
                dialog.close("ok");
            };
            const onCancel = () => dialog.close("");
            const onClose = () => {
                form.removeEventListener("submit", onSubmit);
                cancel.removeEventListener("click", onCancel);
                resolve(dialog.returnValue === "ok");
            };

            form.addEventListener("submit", onSubmit);
            cancel.addEventListener("click", onCancel);
            dialog.addEventListener("close", onClose, { once: true });
            dialog.showModal();
            confirm.focus();
        });
    }

    static showMinimizationSteps(steps: DfaMinimizationStep[]): Promise<boolean> {
        return new Promise((resolve) => {
            const dialog = document.getElementById("minimization-steps-dialog") as HTMLDialogElement;
            const form = dialog.querySelector("form") as HTMLFormElement;
            const list = document.getElementById("minimization-steps") as HTMLElement;
            const cancel = document.getElementById("minimization-steps-cancel") as HTMLButtonElement;
            const confirm = document.getElementById("minimization-steps-confirm") as HTMLButtonElement;

            list.replaceChildren();

            for (const step of steps) {
                const section = document.createElement("section");
                const heading = document.createElement("h3");
                heading.textContent = step.label;
                section.appendChild(heading);

                const partitions = document.createElement("ul");
                step.partitions.forEach((partition, index) => {
                    const item = document.createElement("li");
                    item.textContent = `P${index + 1} = {${partition.join(", ")}}`;
                    partitions.appendChild(item);
                });
                section.appendChild(partitions);
                list.appendChild(section);
            }

            dialog.returnValue = "";
            const onSubmit = (event: Event) => {
                event.preventDefault();
                dialog.close("ok");
            };
            const onCancel = () => dialog.close("");
            const onClose = () => {
                form.removeEventListener("submit", onSubmit);
                cancel.removeEventListener("click", onCancel);
                resolve(dialog.returnValue === "ok");
            };

            form.addEventListener("submit", onSubmit);
            cancel.addEventListener("click", onCancel);
            dialog.addEventListener("close", onClose, { once: true });
            dialog.showModal();
            confirm.focus();
        });
    }

    static startProgress(titleText: string, initialStatus: string) {
        const dialog = document.getElementById("dfa-conversion-dialog") as HTMLDialogElement;
        const title = document.getElementById("dfa-conversion-title") as HTMLElement;
        const status = document.getElementById("dfa-conversion-status") as HTMLElement;
        const progress = document.getElementById("dfa-conversion-progress") as HTMLProgressElement;
        const preventCancel = (event: Event) => event.preventDefault();

        title.textContent = titleText;
        status.textContent = initialStatus;
        progress.value = 0;
        dialog.addEventListener("cancel", preventCancel);
        dialog.showModal();
        status.focus();

        let open = true;
        return {
            update(message: string, value: number) {
                if (status.textContent !== message) status.textContent = message;
                progress.value = Math.max(0, Math.min(1, value));
            },
            close() {
                if (!open) return;
                open = false;
                dialog.removeEventListener("cancel", preventCancel);
                dialog.close();
            },
        };
    }
}
