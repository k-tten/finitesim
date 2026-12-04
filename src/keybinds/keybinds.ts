import { Keybinds } from "../managers/KeybindsManager";
import { history } from "./history";
import { view } from "./view";

export const keybinds: Keybinds = Object.assign({}, history, view);
