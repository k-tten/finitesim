import { HistoryManager } from "../managers/HistoryManager";

const undo = (e: KeyboardEvent) => {
    e.preventDefault();

    HistoryManager.undo();
};

const redo = (e: KeyboardEvent) => {
    e.preventDefault();

    HistoryManager.redo();
};

export const history = {
    "Control+Z": undo,
    "Control+Shift+Z": redo,
    "Control+Y": redo,
};
