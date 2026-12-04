export interface MenuItem {
    label: string;
    action: () => void;
}

export class MenuManager {
    static get element() {
        return document.getElementById("ctx") as HTMLElement;
    }

    static show(x: number, y: number, items: MenuItem[]) {
        const menu = this.element;

        menu.replaceChildren();

        for (const item of items) {
            const button = document.createElement("button");

            button.textContent = item.label;

            button.addEventListener("click", () => {
                this.hide();

                item.action();
            });

            menu.appendChild(button);
        }

        menu.hidden = false;

        const rect = menu.getBoundingClientRect();

        menu.style.left = `${Math.min(x, window.innerWidth - rect.width - 4)}px`;
        menu.style.top = `${Math.min(y, window.innerHeight - rect.height - 4)}px`;
    }

    static hide() {
        this.element.hidden = true;
    }

    static listen() {
        window.addEventListener("pointerdown", (e) => {
            if (!(e.target as HTMLElement).closest("#ctx")) this.hide();
        });

        window.addEventListener("keydown", (e) => e.key === "Escape" && this.hide());

        window.addEventListener("blur", () => this.hide());

        return this;
    }
}
