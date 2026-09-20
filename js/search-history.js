import { SEARCH_HISTORY_KEY, SEARCH_HISTORY_LIMIT, MAX_SEARCH_QUERY_LENGTH } from "./state.js";
import { getItem } from "./item-mapping.js";
import { performSearch } from "./search.js";
import { dom } from "./state.js";
import { escapeHtml } from "./utils.js";

export function renderSearchHistory() {
  if (!dom.searchHistory) {
    return;
  }

  const history = loadSearchHistory();
  if (!history.length) {
    dom.searchHistory.innerHTML = "";
    return;
  }

  dom.searchHistory.innerHTML = `
    <div class="search-history__header">
      <span class="search-history__title">历史搜索</span>
      <button type="button" class="search-history__clear" id="clear-search-history">清空</button>
    </div>
    <div class="search-history__list">
      ${history.map((item) => `
        <button type="button" class="search-history__chip" data-search="${escapeHtml(item)}">${escapeHtml(item)}</button>
      `).join("")}
    </div>
  `;

  dom.searchHistory.querySelectorAll(".search-history__chip").forEach((button) => {
    button.addEventListener("click", async () => {
      const value = button.getAttribute("data-search") || "";
      dom.searchInput.value = value;
      await performSearch(value);
    });
  });

  dom.searchHistory.querySelector("#clear-search-history")?.addEventListener("click", () => {
    try {
      localStorage.removeItem(SEARCH_HISTORY_KEY);
    } catch {
      // Search remains usable when storage is blocked or full.
    }
    renderSearchHistory();
  });
}

export function loadSearchHistory() {
  try {
    const raw = localStorage.getItem(SEARCH_HISTORY_KEY);
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === "string") : [];
  } catch {
    return [];
  }
}

export function saveSearchHistory(keyword) {
  const value = String(keyword || "").trim().slice(0, MAX_SEARCH_QUERY_LENGTH);
  if (!value) {
    return;
  }

  const current = loadSearchHistory().filter((item) => item !== value);
  current.unshift(value);
  const next = current.slice(0, SEARCH_HISTORY_LIMIT);
  try {
    localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(next));
  } catch {
    return;
  }
  renderSearchHistory();
}
