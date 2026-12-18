import { loadCatalog } from "./js/catalog.js";
import { loadGathering } from "./js/data-cache.js";
import { loadQuests } from "./js/quest.js";
import { debugLog } from "./js/debug-log.js";
import { loadItemMapping, loadEnglishNames } from "./js/item-mapping.js";
import { getMarketRegionOptions, loadMarketMetadata, renderMarketOverview, renderPriceTable, renderRegionFilters, renderSalesRankingIdle, setActiveMarketQuality } from "./js/market.js";
import { getSelectedRecipeProfitScope, loadRecipeProfit } from "./js/recipe-profit.js";
import { loadSalesRanking, renderSalesRankingTable, renderSalesRankingTabs } from "./js/sales-ranking.js";
import { renderSearchHistory } from "./js/search-history.js";
import { handleSearchInput, loadItemPage, loadQuestPage, performSearch, renderLoadError, setBootStatus } from "./js/search.js";
import { DEFAULT_ITEM_ID, DEFAULT_ITEM_NAME, MAX_SEARCH_QUERY_LENGTH, dom, state } from "./js/state.js";
import { applyThemeColorInput, initializeTheme, setThemePreference } from "./js/theme.js";
import { escapeHtml, wrapCard } from "./js/utils.js";
import { openWikiSearch } from "./js/wiki.js";

function bindEvents() {
  dom.themeSwitch?.querySelectorAll("[data-theme-mode]").forEach((button) => {
    button.addEventListener("click", () => {
      setThemePreference({
        mode: button.getAttribute("data-theme-mode") || "light",
      });
    });
  });
  dom.themeColorPicker?.addEventListener("input", () => {
    setThemePreference({
      color: dom.themeColorPicker.value,
    });
  });
  dom.themeRgbApply?.addEventListener("click", () => {
    applyThemeColorInput();
  });
  dom.themeRgbInput?.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      applyThemeColorInput();
    }
  });
  dom.searchButton.addEventListener("click", () => performSearch(dom.searchInput.value.trim()));
  dom.searchInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      performSearch(dom.searchInput.value.trim());
    }
  });
  dom.searchInput.addEventListener("input", () => handleSearchInput(dom.searchInput.value.trim()));
  dom.worldFilter.addEventListener("input", renderPriceTable);
  dom.salesRankingScope?.addEventListener("change", () => {
    state.salesRankingToken += 1;
    state.salesRankingScope = dom.salesRankingScope.value || state.salesRankingScope;
    if (dom.salesRankingButton) dom.salesRankingButton.disabled = false;
    renderSalesRankingIdle();
  });
  dom.salesRankingButton?.addEventListener("click", () => loadSalesRanking());
  dom.salesRankingTabs?.querySelectorAll("[data-sales-ranking-mode]").forEach((button) => {
    button.addEventListener("click", () => {
      state.salesRankingMode = button.getAttribute("data-sales-ranking-mode") || "price";
      renderSalesRankingTabs();
      renderSalesRankingTable();
    });
  });
  document.addEventListener("click", (event) => {
    const route = event.target instanceof Element ? event.target.closest("a.route-link") : null;
    if (route && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey && event.button === 0) {
      const url = new URL(route.href);
      const id = Number(url.searchParams.get("id"));
      if (url.origin !== location.origin || !Number.isSafeInteger(id) || id <= 0) return;
      event.preventDefault();
      window.clearTimeout(state.searchTimer);
      const token = ++state.searchToken;
      dom.searchButton.disabled = false;
      dom.searchButton.textContent = "搜索";
      dom.searchResults.classList.add("hidden");
      const load = url.searchParams.get("type") === "quest" ? loadQuestPage : loadItemPage;
      load(id).catch(error => { if (state.searchToken === token) renderLoadError(error); });
      window.scrollTo(0, 0);
      return;
    }
    const wikiTarget = event.target instanceof Element ? event.target.closest("[data-wiki-search]") : null;
    if (wikiTarget) {
      event.preventDefault();
      openWikiSearch(wikiTarget.getAttribute("data-wiki-search") || "");
      return;
    }

    if (!dom.searchResults.contains(event.target) && event.target !== dom.searchInput) {
      dom.searchResults.classList.add("hidden");
    }
  });

  document.addEventListener("click", (event) => {
    const profitTarget = event.target instanceof Element ? event.target.closest("[data-profit-recipe-id]") : null;
    if (!profitTarget) {
      return;
    }

    event.preventDefault();
    const recipeId = Number(profitTarget.getAttribute("data-profit-recipe-id") || 0);
    const recipe = state.currentCraftRecipes.get(recipeId);
    if (recipe) {
      loadRecipeProfit(recipe, getSelectedRecipeProfitScope(recipeId));
    }
  });
}

async function loadFromUrl({ replace = false } = {}) {
  const params = new URLSearchParams(window.location.search);
  const type = params.get("type");
  const id = Number(params.get("id"));
  const keyword = String(params.get("q") || "").trim().slice(0, MAX_SEARCH_QUERY_LENGTH);

  if (type === "quest" && Number.isSafeInteger(id) && id > 0) {
    await loadQuestPage(id, { replace });
    return;
  }

  if (type === "item" && Number.isSafeInteger(id) && id > 0) {
    await loadItemPage(id, { replace });
    return;
  }

  if (keyword) {
    dom.searchInput.value = keyword;
    await performSearch(keyword, { replace });
    return;
  }

  dom.searchInput.value = DEFAULT_ITEM_NAME;
  await loadItemPage(DEFAULT_ITEM_ID, { replace: true });
}

function renderFatalError(error) {
  const message = escapeHtml(error?.message || String(error));
  const markup = `<div class="notice notice--warn">无法初始化数据源。<br>错误信息：${message}</div>`;
  dom.itemOverview.innerHTML = wrapCard("物品总览", "加载失败", markup);
  dom.marketOverview.innerHTML = wrapCard("市场总览", "加载失败", markup);
  dom.obtainPanel.innerHTML = wrapCard("获取方式", "加载失败", markup);
  dom.craftPanel.innerHTML = wrapCard("制作配方", "加载失败", markup);
  dom.usagePanel.innerHTML = wrapCard("用途", "加载失败", markup);
}

async function bootstrap() {
  initializeTheme();
  renderRegionFilters(["全部"]);
  bindEvents();
  renderSearchHistory();

  try {
    setBootStatus("可搜索物品，正在更新区服");
    state.worldRequest = loadMarketMetadata().then(() => {
      renderRegionFilters(getMarketRegionOptions());
      for (const selector of document.querySelectorAll("[data-profit-scope-recipe-id]")) {
        const selected = selector.value;
        selector.innerHTML = dom.salesRankingScope.innerHTML;
        selector.value = selected;
      }
    }).catch(error => {
      debugLog(`[marketMetadata:failed] error=${error?.message || error}`);
    }).finally(() => { state.worldRequest = null; });

    // The landing item is known before any download. Full search builds in parallel.
    state.itemMappingById = new Map([[DEFAULT_ITEM_ID, {
      itemId: DEFAULT_ITEM_ID, name: DEFAULT_ITEM_NAME, fast: true,
    }]]);
    // Start each table once. Its consumers share the in-flight promise.
    loadItemMapping().then(loadEnglishNames).catch(error => debugLog(error.message));
    Promise.allSettled([loadCatalog(), loadGathering(), loadQuests()]);
    await loadFromUrl({ replace: true });
  } catch (error) {
    console.error(error);
    setBootStatus("初始化失败");
    renderFatalError(error);
  }
}

// ES-module scripts are deferred and may run after DOMContentLoaded has
// already fired, so gate on readyState rather than only listening for the
// event — otherwise bootstrap() can silently never run and no events bind.
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bootstrap);
} else {
  bootstrap();
}

window.addEventListener("popstate", () => {
  state.searchToken += 1;
  window.clearTimeout(state.searchTimer);
  const routeLoad = loadFromUrl({ replace: true });
  const routeToken = state.entityLoadToken;
  routeLoad.catch((error) => {
    if (routeToken !== state.entityLoadToken) return;
    console.error(error);
    setBootStatus("页面加载失败");
    renderLoadError(error);
  });
});

document.addEventListener("click", (event) => {
  const qualityTarget = event.target instanceof Element ? event.target.closest("[data-market-quality]") : null;
  if (!qualityTarget) {
    return;
  }

  event.preventDefault();
  setActiveMarketQuality(qualityTarget.getAttribute("data-market-quality") || "all");
  if (state.currentEntity?.type === "item") {
    renderMarketOverview(state.currentEntity.data, state.currentWorldRows);
  }
  renderPriceTable();
});
