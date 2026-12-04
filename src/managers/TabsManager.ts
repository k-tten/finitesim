import { createAutomaton } from "../automaton/model";
import { $ } from "../dom";
import { ModalManager } from "./ModalManager";
import { SandboxManager } from "./SandboxManager";

export class TabsManager {
    static render() {
        const bar = $("tabs");

        bar.replaceChildren();

        for (const t of SandboxManager.tabs) {
            const el = document.createElement("div");

            el.className = `tab${t.id === SandboxManager.activeId ? " active" : ""}`;
            el.textContent = t.name;
            el.title = "Double-click to rename";

            el.addEventListener("click", () => t.id !== SandboxManager.activeId && SandboxManager.selectTab(t.id));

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

        add.addEventListener("click", () => {
            const a = createAutomaton(`Automaton ${SandboxManager.tabs.length + 1}`);

            SandboxManager.tabs.push(a);

            SandboxManager.selectTab(a.id);
        });

        bar.appendChild(add);
    }
}
