import { Automaton } from "../automaton/model";
import { SAVE_DELAY, STORAGE_KEY } from "../constants";

export interface Saved {
    tabs: Automaton[];
    active: string;
    settings?: {
        loopsAlwaysUpright?: boolean;
    };
}

export class StorageManager {
    static #timer: number | undefined;

    static load(): Saved | null {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);

            if (!raw) return null;

            const data = JSON.parse(raw) as Saved;

            if (!Array.isArray(data.tabs) || data.tabs.length === 0) return null;

            return data;
        } catch {
            return null;
        }
    }

    static save(data: Saved) {
        window.clearTimeout(this.#timer);

        this.#timer = window.setTimeout(() => {
            try {
                localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
            } catch {
                /* storage full or unavailable */
            }
        }, SAVE_DELAY);
    }
}
