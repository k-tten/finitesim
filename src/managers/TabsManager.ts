import { createAutomaton, type AutomatonType } from "../automaton/model";
import { $ } from "../dom";
import { ModalManager } from "./ModalManager";
import { SandboxManager } from "./SandboxManager";
import { SettingsManager } from "./SettingsManager";

export class TabsManager {
    static #draggedTabId: string | null = null;

    static #suppressClickUntil = 0;

    static render() {
        const bar = $("tabs");

        bar.replaceChildren();

        for (const t of SandboxManager.tabs) {
            const el = document.createElement("div");

            el.className = `tab${t.id === SandboxManager.activeId ? " active" : ""}`;
            el.dataset.tabId = t.id;
            el.draggable = true;
            el.title = "Drag to reorder; double-click to rename";

            const label = document.createElement("span");
            label.className = "tab-label";

            const visibleLabel = document.createElement("span");
            visibleLabel.className = "tab-label-visible";
            visibleLabel.textContent = t.name;
            label.appendChild(visibleLabel);

            const reserveLabel = document.createElement("span");
            reserveLabel.className = "tab-label-reserve";
            reserveLabel.textContent = t.name;
            reserveLabel.setAttribute("aria-hidden", "true");
            label.appendChild(reserveLabel);

            el.appendChild(label);

            el.addEventListener("click", (event) => {
                if (performance.now() < this.#suppressClickUntil) {
                    event.preventDefault();
                    event.stopPropagation();
                    return;
                }
                if (t.id !== SandboxManager.activeId) SandboxManager.selectTab(t.id);
            });

            el.addEventListener("dragstart", (event) => {
                const drag = event as DragEvent;
                this.#draggedTabId = t.id;
                drag.dataTransfer?.setData("text/plain", t.id);
                if (drag.dataTransfer) drag.dataTransfer.effectAllowed = "move";
                el.classList.add("dragging");
            });

            el.addEventListener("dragover", (event) => {
                const drag = event as DragEvent;
                if (!this.#draggedTabId || this.#draggedTabId === t.id) return;

                drag.preventDefault();
                if (drag.dataTransfer) drag.dataTransfer.dropEffect = "move";

                const after = drag.clientX >= el.getBoundingClientRect().left + el.getBoundingClientRect().width / 2;
                el.classList.toggle("drop-before", !after);
                el.classList.toggle("drop-after", after);
            });

            el.addEventListener("dragleave", (event) => {
                if (!el.contains(event.relatedTarget as Node | null)) {
                    el.classList.remove("drop-before", "drop-after");
                }
            });

            el.addEventListener("drop", (event) => {
                const drag = event as DragEvent;
                drag.preventDefault();

                const sourceId = this.#draggedTabId ?? "";
                const rect = el.getBoundingClientRect();
                const after = drag.clientX >= rect.left + rect.width / 2;
                this.#clearDropIndicators();
                if (sourceId && sourceId !== t.id) {
                    if (this.#reorder(sourceId, t.id, after)) {
                        this.#suppressClickUntil = performance.now() + 250;
                    }
                }
            });

            el.addEventListener("dragend", () => {
                this.#draggedTabId = null;
                this.#clearDropIndicators();
            });

            el.addEventListener("dblclick", async () => {
                const name = await ModalManager.askText("Rename automaton", t.name);

                if (name?.trim()) {
                    t.name = name.trim();

                    this.render();

                    SandboxManager.persist();
                }
            });

            if (SandboxManager.tabs.length > 1) {
                const close = document.createElement("button");

                close.className = "x";
                close.textContent = "×";
                close.title = "Close tab";
                close.draggable = false;

                close.addEventListener("click", async (e) => {
                    e.stopPropagation();

                    if (await ModalManager.confirm(`Delete "${t.name}"? This cannot be undone.`)) {
                        SandboxManager.closeTab(t.id);
                    }
                });

                el.appendChild(close);
            }

            bar.appendChild(el);
        }

        const add = document.createElement("button");

        add.id = "addtab";
        add.textContent = "+";
        add.title = "New automaton";

        add.addEventListener("click", async () => {
            let type: AutomatonType = "finite";
            if (SettingsManager.moreAutomatons) {
                const choice = await ModalManager.chooseWithCancel(
                    "Choose the type of automaton to create.",
                    "Finite",
                    "Pushdown",
                );
                if (choice === null) return;
                type = choice ? "finite" : "pushdown";
            }
            const a = createAutomaton(`Automaton ${SandboxManager.tabs.length + 1}`, type);

            SandboxManager.tabs.push(a);

            SandboxManager.selectTab(a.id);
        });

        bar.appendChild(add);
    }

    static #reorder(sourceId: string, targetId: string, after: boolean): boolean {
        const sourceIndex = SandboxManager.tabs.findIndex((tab) => tab.id === sourceId);
        const targetIndexBefore = SandboxManager.tabs.findIndex((tab) => tab.id === targetId);
        if (sourceIndex < 0 || targetIndexBefore < 0) return false;

        const [source] = SandboxManager.tabs.splice(sourceIndex, 1);
        const targetIndex = SandboxManager.tabs.findIndex((tab) => tab.id === targetId);
        const insertIndex = targetIndex + Number(after);
        if (insertIndex === sourceIndex) {
            SandboxManager.tabs.splice(sourceIndex, 0, source);
            return false;
        }
        SandboxManager.tabs.splice(insertIndex, 0, source);
        this.render();
        SandboxManager.persist();
        return true;
    }

    static #clearDropIndicators() {
        $("tabs").querySelectorAll(".drop-before, .drop-after, .dragging").forEach((tab) => {
            tab.classList.remove("drop-before", "drop-after", "dragging");
        });
    }
}
