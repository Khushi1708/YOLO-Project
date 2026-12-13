// ES-module face of rules-core.js (a classic UMD script so Node tests can load it too).
import "./rules-core.js";
export const { RuleEngine, describe, message } = globalThis.RulesCore;
