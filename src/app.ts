import { keybinds } from "./keybinds/keybinds";
import { HistoryManager } from "./managers/HistoryManager";
import { IOManager } from "./managers/IOManager";
import { KeybindsManager } from "./managers/KeybindsManager";
import { MenuManager } from "./managers/MenuManager";
import { SandboxManager } from "./managers/SandboxManager";
import { TestingManager } from "./managers/TestingManager";

MenuManager.listen();

IOManager.listen();

TestingManager.listen();

HistoryManager.listen();

SandboxManager.setup();

KeybindsManager.listen(keybinds);
