import { DEBUG_LOG_KEY } from "./state.js";
import { getItem } from "./item-mapping.js";
import { fetchJson } from "./net.js";

export function debugLog(message) {
  try {
    const current = loadDebugLog();
    current.push(`[${new Date().toLocaleString("zh-CN", { hour12: false })}] ${message}`);
    const next = current.slice(-200);
    localStorage.setItem(DEBUG_LOG_KEY, JSON.stringify(next));
    if (window.__HOST_BRIDGE__) {
      fetchJson("/__debug_log", {
        method: "POST",
        headers: {
          "Content-Type": "application/json; charset=utf-8",
        },
        body: JSON.stringify({ Message: message }),
        timeoutMs: 2000,
      }).catch(() => {});
    }
  } catch {
    // ignore debug log failures
  }
}

export function loadDebugLog() {
  try {
    const raw = localStorage.getItem(DEBUG_LOG_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
