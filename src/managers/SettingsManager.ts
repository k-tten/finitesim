import { $ } from "../dom";

import type { FsmCanvas } from "../canvas/FsmCanvas";

export interface SettingsData {
    moreAutomatons?: boolean;
    skipSteps?: boolean;
    loopsAlwaysUpright?: boolean;
    highlightDeadStates?: boolean;
    highlightMissingTransitions?: boolean;
    showEpsilonClosures?: boolean;
    saveAsSvg?: boolean;
}

export class SettingsManager {
    static moreAutomatons = false;
    static skipSteps = false;
    static loopsAlwaysUpright = false;
    static highlightDeadStates = false;
    static highlightMissingTransitions = false;
    static showEpsilonClosures = false;
    static saveAsSvg = false;

    static setup(canvas: FsmCanvas, saved: SettingsData | undefined, onChange: () => void): void {
        this.moreAutomatons = saved?.moreAutomatons ?? false;
        this.skipSteps = saved?.skipSteps ?? false;
        this.loopsAlwaysUpright = saved?.loopsAlwaysUpright ?? false;
        this.highlightDeadStates = saved?.highlightDeadStates ?? false;
        this.highlightMissingTransitions = saved?.highlightMissingTransitions ?? false;
        this.showEpsilonClosures = saved?.showEpsilonClosures ?? false;
        this.saveAsSvg = saved?.saveAsSvg ?? false;
        canvas.loopsAlwaysUpright = this.loopsAlwaysUpright;
        canvas.highlightDeadStates = this.highlightDeadStates;
        canvas.highlightMissingTransitions = this.highlightMissingTransitions;
        canvas.showEpsilonClosures = this.showEpsilonClosures;

        const menu = $("settings-menu") as HTMLDetailsElement;
        document.addEventListener("pointerdown", (event) => {
            if (!menu.contains(event.target as Node)) menu.open = false;
        });

        const moreAutomatons = $("more-automatons") as HTMLInputElement;
        moreAutomatons.checked = this.moreAutomatons;
        moreAutomatons.addEventListener("change", () => {
            this.moreAutomatons = moreAutomatons.checked;
            onChange();
        });

        const skipSteps = $("skip-steps") as HTMLInputElement;
        skipSteps.checked = this.skipSteps;
        skipSteps.addEventListener("change", () => {
            this.skipSteps = skipSteps.checked;
            onChange();
        });

        const option = $("loops-always-upright") as HTMLInputElement;
        option.checked = this.loopsAlwaysUpright;
        option.addEventListener("change", () => {
            this.loopsAlwaysUpright = option.checked;
            canvas.loopsAlwaysUpright = this.loopsAlwaysUpright;
            canvas.render();
            onChange();
        });

        const deadStates = $("highlight-dead-states") as HTMLInputElement;
        deadStates.checked = this.highlightDeadStates;
        deadStates.addEventListener("change", () => {
            this.highlightDeadStates = deadStates.checked;
            canvas.highlightDeadStates = this.highlightDeadStates;
            canvas.render();
            onChange();
        });

        const missingTransitions = $("highlight-missing-transitions") as HTMLInputElement;
        missingTransitions.checked = this.highlightMissingTransitions;
        missingTransitions.addEventListener("change", () => {
            this.highlightMissingTransitions = missingTransitions.checked;
            canvas.highlightMissingTransitions = this.highlightMissingTransitions;
            canvas.render();
            onChange();
        });

        const epsilonClosures = $("show-epsilon-closures") as HTMLInputElement;
        epsilonClosures.checked = this.showEpsilonClosures;
        epsilonClosures.addEventListener("change", () => {
            this.showEpsilonClosures = epsilonClosures.checked;
            canvas.showEpsilonClosures = this.showEpsilonClosures;
            canvas.render();
            onChange();
        });

        const saveAsSvg = $("save-as-svg") as HTMLInputElement;
        saveAsSvg.checked = this.saveAsSvg;
        saveAsSvg.addEventListener("change", () => {
            this.saveAsSvg = saveAsSvg.checked;
            onChange();
        });
    }

    static save(): SettingsData {
        return {
            moreAutomatons: this.moreAutomatons,
            skipSteps: this.skipSteps,
            loopsAlwaysUpright: this.loopsAlwaysUpright,
            highlightDeadStates: this.highlightDeadStates,
            highlightMissingTransitions: this.highlightMissingTransitions,
            showEpsilonClosures: this.showEpsilonClosures,
            saveAsSvg: this.saveAsSvg,
        };
    }
}
