export type Keybinds = Record<string, (e: KeyboardEvent) => void>;

export class KeybindsManager {
    /** Builds a chord like "Control+Shift+Z" from an event; Meta counts as Control. */
    static chord(e: KeyboardEvent) {
        const keys: string[] = [];

        if (e.ctrlKey || e.metaKey) keys.push("Control");
        if (e.altKey) keys.push("Alt");
        if (e.shiftKey) keys.push("Shift");

        keys.push(e.key.length === 1 ? e.key.toUpperCase() : e.key);

        return keys.join("+");
    }

    static listen(keybinds: Keybinds) {
        window.addEventListener("keydown", (e) => {
            if ((e.target as HTMLElement).closest("input, textarea, select, [contenteditable], dialog")) return;

            keybinds[this.chord(e)]?.(e);
        });

        return this;
    }
}
