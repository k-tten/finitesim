import { keybinds } from "./keybinds/keybinds";
import { ComparisonManager } from "./managers/ComparisonManager";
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

ComparisonManager.listen();

KeybindsManager.listen(keybinds);
