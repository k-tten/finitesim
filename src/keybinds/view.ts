import { SandboxManager } from "../managers/SandboxManager";

export const view = {
    F: () => SandboxManager.canvas.fit(),
    O: () => SandboxManager.organize(),
    Escape: () => {
        if (SandboxManager.canvas.linkFrom) SandboxManager.cancelLink();
    },
};
