import { fromGrammar, fromRegex } from "../automaton/convert";
import { Automaton, Sim, runInstant, simStatus, startSim } from "../automaton/model";
import { exportJson, shareUrl } from "../automaton/serialize";
import type { Caption } from "../canvas/FsmCanvas";
import { $ } from "../dom";
import { ModalManager } from "./ModalManager";
import { SandboxManager } from "./SandboxManager";
import { SettingsManager } from "./SettingsManager";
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
    static async #buildFrom(
        message: string,
        convert: (text: string) => Automaton,
        multiline: boolean,
        open: (automaton: Automaton) => void | Promise<void> = (automaton) =>
            SandboxManager.openAutomaton(automaton, true),
    ) {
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

        await open(convert(text));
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

    static #downloadSvg(svg: SVGSVGElement, name: string) {
        const content = new XMLSerializer().serializeToString(svg);
        const url = URL.createObjectURL(new Blob([content], { type: "image/svg+xml;charset=utf-8" }));
        this.#download(url, `${this.#safeName(name)}.svg`);
    }

    static #downloadSnapshot(image: HTMLCanvasElement | SVGSVGElement, name: string) {
        if (image instanceof HTMLCanvasElement) this.#downloadImage(image, name);
        else this.#downloadSvg(image, name);
    }

    static #stepCaption(a: Automaton, s: Sim, pos: number): Caption {
        const view: Sim = { ...s, pos };
        const status = simStatus(a, view);
        const verdict =
            status === "accepted"
                ? " — Accepted"
                : status === "rejected"
                  ? " — Not accepted"
                  : status === "limit"
                    ? " — Inconclusive"
                    : "";

        return {
            chars: s.input,
            pos,
            info: `Step ${pos} of ${s.input.length}${verdict}`,
        };
    }

    static #stepSnapshot(a: Automaton, s: Sim, pos: number) {
        const caption = this.#stepCaption(a, s, pos);
        const status = simStatus(a, { ...s, pos });
        const color = TestingManager.color(a, status);
        return SettingsManager.saveAsSvg
            ? SandboxManager.canvas.snapshotSvg(s.history[pos], color, caption)
            : SandboxManager.canvas.snapshot(s.history[pos], color, caption);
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

        this.#downloadSnapshot(this.#stepSnapshot(a, sim, sim.pos), `${a.name}-step${sim.pos}`);
    }

    static #saveAllSteps() {
        const a = SandboxManager.current;
        const text = TestingManager.readInput();

        if (text === null) return;

        const full = runInstant(a, text).sim;
        if (SettingsManager.saveAsSvg) {
            const tiles = full.history.map((_, i) => SandboxManager.canvas.snapshotSvg(
                full.history[i],
                TestingManager.color(a, simStatus(a, { ...full, pos: i })),
                this.#stepCaption(a, full, i),
            ));
            const tileWidth = Math.max(...tiles.map((tile) => Number(tile.getAttribute("width"))));
            const tileHeight = Math.max(...tiles.map((tile) => Number(tile.getAttribute("height"))));
            const cols = Math.min(3, tiles.length);
            const rows = Math.ceil(tiles.length / cols);
            const out = document.createElementNS("http://www.w3.org/2000/svg", "svg");
            out.setAttribute("xmlns", "http://www.w3.org/2000/svg");
            out.setAttribute("width", `${tileWidth * cols}`);
            out.setAttribute("height", `${tileHeight * rows}`);
            out.setAttribute("viewBox", `0 0 ${tileWidth * cols} ${tileHeight * rows}`);
            const background = document.createElementNS("http://www.w3.org/2000/svg", "rect");
            background.setAttribute("width", `${tileWidth * cols}`);
            background.setAttribute("height", `${tileHeight * rows}`);
            background.setAttribute("fill", "#ffffff");
            out.appendChild(background);

            tiles.forEach((tile, i) => {
                const x = (i % cols) * tileWidth;
                const y = Math.floor(i / cols) * tileHeight;
                tile.setAttribute("x", `${x}`);
                tile.setAttribute("y", `${y}`);
                out.appendChild(tile);
                const border = document.createElementNS("http://www.w3.org/2000/svg", "rect");
                border.setAttribute("x", `${x + 0.5}`);
                border.setAttribute("y", `${y + 0.5}`);
                border.setAttribute("width", `${tileWidth - 1}`);
                border.setAttribute("height", `${tileHeight - 1}`);
                border.setAttribute("fill", "none");
                border.setAttribute("stroke", "#d1d5db");
                out.appendChild(border);
            });
            this.#downloadSvg(out, `${a.name}-all-steps`);
            return;
        }

        const tiles = full.history.map((_, i) => {
            const status = simStatus(a, { ...full, pos: i });
            return SandboxManager.canvas.snapshot(
                full.history[i],
                TestingManager.color(a, status),
                this.#stepCaption(a, full, i),
            );
        });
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
                (automaton) => SandboxManager.animateRegexConstruction(automaton),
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

        $("saveimg").addEventListener("click", () => {
            const image = SettingsManager.saveAsSvg
                ? SandboxManager.canvas.snapshotSvg(new Set(), "", null)
                : SandboxManager.canvas.snapshot(new Set(), "", null);
            this.#downloadSnapshot(image, SandboxManager.current.name);
        });

        $("savestep").addEventListener("click", () => this.#saveStep());
        $("saveall").addEventListener("click", () => this.#saveAllSteps());

        return this;
    }
}
