import { Automaton } from "./model";

const KEY = "finitesim.v1";

export interface Saved {
    tabs: Automaton[];
    active: string;
}

export function loadSaved(): Saved | null {
    try {
        const raw = localStorage.getItem(KEY);
        if (!raw) return null;
        const data = JSON.parse(raw) as Saved;
        if (!Array.isArray(data.tabs) || data.tabs.length === 0) return null;
        return data;
    } catch {
        return null;
    }
}

let timer: number | undefined;

export function save(data: Saved): void {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
        try {
            localStorage.setItem(KEY, JSON.stringify(data));
        } catch {
            /* storage full or unavailable */
        }
    }, 150);
}
