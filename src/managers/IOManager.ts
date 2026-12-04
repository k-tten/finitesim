import { fromGrammar, fromRegex } from "../automaton/convert";
import { Automaton, Sim, runInstant, simStatus, startSim } from "../automaton/model";
import { exportJson, shareUrl } from "../automaton/serialize";
import { $ } from "../dom";
import { ModalManager } from "./ModalManager";
import { SandboxManager } from "./SandboxManager";
import { TestingManager } from "./TestingManager";

export class IOManager {
    static #download(blobUrl: string, filename: string) {
        const link = document.createElement("a");

        link.href = blobUrl;
        link.download = filename;
        link.click();

        URL.revokeObjectURL(blobUrl);
    }

    static #safeName(name: string) {
        return name.replace(/[^\w.-]+/g, "_") || "automaton";
    }

    static #exportJson() {
        const a = SandboxManager.current;
        const url = URL.createObjectURL(new Blob([exportJson(a)], { type: "application/json" }));

        this.#download(url, `${this.#safeName(a.name)}.json`);
    }

    /** Asks for text, validating with the converter so errors show inline in the dialog. */
    static async #buildFrom(message: string, convert: (text: string) => Automaton, multiline: boolean) {
        const text = await ModalManager.askText(
            message,
            "",
            (v) => {
                try {
                    convert(v);

                    return null;
                } catch (err) {
                    return (err as Error).message;
                }
            },
            multiline,
        );

        if (text === null) return;

        SandboxManager.openAutomaton(convert(text), true);
    }

    static async #importFile(e: Event) {
        const input = e.target as HTMLInputElement;
        const file = input.files?.[0];

        input.value = "";

        if (!file) return;

        try {
            SandboxManager.openImported(await file.text());
        } catch (err) {
            alert(`Import failed: ${(err as Error).message}`);
        }
    }

    static async #copy(getText: () => string | Promise<string>, hint: string) {
        try {
            await navigator.clipboard.writeText(await getText());

            SandboxManager.setHint(hint);
        } catch {
            alert("Could not access the clipboard.");
        }
    }

    static async #pasteJson() {
        let text: string | null = null;

        try {
            text = await navigator.clipboard.readText();
        } catch {
            text = window.prompt("Paste automaton JSON:");
        }

        if (!text || !text.trim()) return;

        try {
            SandboxManager.openImported(text);
        } catch (err) {
            alert(`Paste failed: ${(err as Error).message}`);
        }
    }

    // ---------- image export ----------

    static #downloadImage(canvas: HTMLCanvasElement, name: string) {
        canvas.toBlob((blob) => {
            if (!blob) return;

            this.#download(URL.createObjectURL(blob), `${this.#safeName(name)}.png`);
        }, "image/png");
    }

    static #stepSnapshot(a: Automaton, s: Sim, pos: number) {
        const view: Sim = { ...s, pos };
        const status = simStatus(a, view);
        const verdict = status === "accepted" ? " — Accepted" : status === "rejected" ? " — Not accepted" : "";

        return SandboxManager.canvas.snapshot(s.history[pos], TestingManager.color(a, status), {
            chars: s.input,
            pos,
            info: `Step ${pos} of ${s.input.length}${verdict}`,
        });
    }

    static #saveStep() {
        const a = SandboxManager.current;

        if (!TestingManager.sim) {
            const text = TestingManager.readInput();

            if (text === null) return;

            TestingManager.sim = startSim(a, text);

            void TestingManager.show();
        }

        const sim = TestingManager.sim!;

        this.#downloadImage(this.#stepSnapshot(a, sim, sim.pos), `${a.name}-step${sim.pos}`);
    }

    static #saveAllSteps() {
        const a = SandboxManager.current;
        const text = TestingManager.readInput();

        if (text === null) return;

        const full = runInstant(a, text).sim;
        const tiles = full.history.map((_, i) => this.#stepSnapshot(a, full, i));
        const cols = Math.min(3, tiles.length);
        const rows = Math.ceil(tiles.length / cols);
        const tw = Math.max(...tiles.map((t) => t.width));
        const th = Math.max(...tiles.map((t) => t.height));
        const out = document.createElement("canvas");

        out.width = tw * cols;
        out.height = th * rows;

        const ctx = out.getContext("2d")!;

        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, out.width, out.height);
        ctx.strokeStyle = "#d1d5db";

        tiles.forEach((t, i) => {
            const x = (i % cols) * tw;
            const y = Math.floor(i / cols) * th;

            ctx.drawImage(t, x, y);
            ctx.strokeRect(x + 0.5, y + 0.5, tw - 1, th - 1);
        });

        this.#downloadImage(out, `${a.name}-all-steps`);
    }

    static listen() {
        const menu = $("iomenu") as HTMLDetailsElement;

        menu.addEventListener("click", (e) => {
            if ((e.target as HTMLElement).closest("button")) menu.open = false;
        });

        document.addEventListener("pointerdown", (e) => {
            if (!menu.contains(e.target as Node)) menu.open = false;
        });

        $("export").addEventListener("click", () => this.#exportJson());

        $("fromregex").addEventListener("click", () =>
            this.#buildFrom(
                "Regex (symbols are any characters; supports | * + ? ( ) [a-z] . {n,m} ε ∅ and \\ to escape)",
                fromRegex,
                false,
            ),
        );

        $("fromgrammar").addEventListener("click", () =>
            this.#buildFrom(
                "Regular grammar, one rule per line, e.g.\nS -> 0 S | 1 A | ε\nA -> 1 S\nUppercase letters are nonterminals; " +
                    "everything else is a terminal. The first rule's left side is the start (or add 'Start: X').",
                fromGrammar,
                true,
            ),
        );

        $("import").addEventListener("click", () => ($("importfile") as HTMLInputElement).click());
        $("importfile").addEventListener("change", (e) => this.#importFile(e));

        $("copyjson").addEventListener("click", () =>
            this.#copy(() => exportJson(SandboxManager.current), "Copied JSON to clipboard."),
        );

        $("copylink").addEventListener("click", () =>
            this.#copy(() => shareUrl(SandboxManager.current, location.href), "Copied link to clipboard."),
        );

        $("pastejson").addEventListener("click", () => this.#pasteJson());

        $("saveimg").addEventListener("click", () =>
            this.#downloadImage(SandboxManager.canvas.snapshot(new Set(), "", null), SandboxManager.current.name),
        );

        $("savestep").addEventListener("click", () => this.#saveStep());
        $("saveall").addEventListener("click", () => this.#saveAllSteps());

        return this;
    }
}
