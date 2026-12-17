import { getCatalogDetails } from "./catalog.js";
import { ENCYCLOPEDIA_API, SEARCH_RESULT_LIMIT, MAX_SEARCH_QUERY_LENGTH } from "./state.js";
import { debugLog } from "./debug-log.js";
import { buildResolvedAliasItems, getItem, getItemAliasMeta, getPreferredItemName, rememberResolvedAlias, resolveKnownItemAlias, searchItems, searchItemsFromMapping } from "./item-mapping.js";
import { getMarketRows, renderMarketOverview, renderPriceTable } from "./market.js";
import { fetchJson } from "./net.js";
import { collectShopSources, getGilShopIds, getShopSources } from "./npc-shops.js";
import { getQuest, getQuestChainData, parseQuestSearchIntent, renderQuestOverview, renderQuestPanels, renderQuestReferenceCard, searchQuests } from "./quest.js";
import { getDefaultRecipeProfitScopeValue, getRecipeProfitScopeOptions } from "./recipe-profit.js";
import { saveSearchHistory } from "./search-history.js";
import { FETCH_LIMITS, dom, recipeColumns, state } from "./state.js";
import { collectRecipeIngredients, escapeHtml, flattenLinkObject, flattenLinkValues, formatNumber, normalizeSearchKey, summarizeSourceLinks, uniqueNumbers, wrapCard } from "./utils.js";
import { buildWikiSearchUrl, openWikiSearch, renderBackgroundIconStyle, renderExternalButton, renderOverviewIcon, renderRouteLink, renderWikiOpenButton, toIconUrl } from "./wiki.js";

// Routing/status helpers shared by the search flow and the app entry point.
// Kept here (not in app.js) so search.js never imports the entry module —
// that would create a load-time cycle.
export function updateRoute(type, id, name, replace = false) {
  const url = new URL(window.location.href);
  url.searchParams.delete("q");
  url.searchParams.set("type", type);
  url.searchParams.set("id", String(id));
  if (name) {
    url.searchParams.set("name", name);
  } else {
    url.searchParams.delete("name");
  }

  if (replace) {
    history.replaceState({}, "", url);
  } else {
    history.pushState({}, "", url);
  }
}

export function setBootStatus(text) {
  dom.bootStatus.textContent = text;
  debugLog(`[status] ${text}`);
}

export async function loadItemPage(itemId, { replace = false } = {}) {
  const loadToken = ++state.entityLoadToken;
  setBootStatus(`正在载入物品 #${itemId}`);
  const item = await getItem(itemId);
  if (loadToken !== state.entityLoadToken) {
    return;
  }
  updateRoute("item", item.ID, item.Name, replace);
  state.currentEntity = { type: "item", data: item };
  state.currentWorldRows = [];
  state.marketStatus = "loading";
  state.currentCraftRecipes = new Map();
  dom.searchInput.value = getPreferredItemName(item);
  dom.craftPanel.innerHTML = dom.usagePanel.innerHTML = dom.obtainPanel.innerHTML = '<div class="loading">正在读取关联资料</div>';
  renderItemOverview(item);
  renderMarketOverview(item, []);
  renderPriceTable();

  const links = item.GameContentLinks || {};
  const craftRecipeIds = uniqueNumbers(flattenLinkValues(links.Recipe?.ItemResult));
  const usageRecipeIds = uniqueNumbers(flattenLinkObject(links.Recipe, /^ItemIngredient/));
  const gatheringItemIds = uniqueNumbers(flattenLinkValues(links.GatheringItem?.Item));
  const gilShopIds = getGilShopIds(item);

  const limitedUsageRecipeIds = usageRecipeIds.slice(0, FETCH_LIMITS.usageRecipes);
  const craftIds = craftRecipeIds.slice(0, FETCH_LIMITS.craftRecipes);
  const gatherIds = gatheringItemIds.slice(0, FETCH_LIMITS.gatherItems);
  const aliasMeta = getItemAliasMeta(itemId);
  const shouldSkipRelatedQuestSearch = !!aliasMeta?.fast || !Object.keys(links || {}).length;
  const marketRowsPromise = getMarketRows(itemId);
  marketRowsPromise.then((marketRows) => {
    if (loadToken !== state.entityLoadToken) return;
    state.marketStatus = marketRows.every(row => row.fetchFailed) ? "error" : "ready";
    state.currentWorldRows = marketRows;
    renderMarketOverview(item, marketRows);
    renderPriceTable();
  }).catch((error) => {
    if (loadToken !== state.entityLoadToken) return;
    state.marketStatus = "error";
    console.error("读取市场数据失败", error);
    renderMarketOverview(item, []);
    renderPriceTable();
  });

  const local = aliasMeta?.fast ? await getCatalogDetails(itemId, FETCH_LIMITS).catch(error => {
    console.error("本地配方与商店资料加载失败", error);
    return null;
  }) : null;
  if (loadToken !== state.entityLoadToken) return;
  if (local) {
    const enriched = {
      ...item, localCatalog: true, PriceMid: local.price,
      GameContentLinks: { ...links, GilShopItem: local.shopIds },
    };
    renderObtainPanel(enriched, [], [], local.usage, local.usageCount, local.craftCount, [], local.vendors);
    renderCraftPanel(local.craft, local.craftCount, []);
    renderUsagePanel(local.usage, local.usageCount, item.ID);
    await marketRowsPromise;
    if (loadToken === state.entityLoadToken) {
      setBootStatus(state.marketStatus === "error" ? "市场价格读取失败，请重新查询" : `已载入：${getPreferredItemName(item)}`);
    }
    return;
  }
  if (aliasMeta?.fast) {
    const warning = '<div class="notice notice--warn">本地关联资料读取失败，请刷新重试。</div>';
    dom.craftPanel.innerHTML = dom.usagePanel.innerHTML = dom.obtainPanel.innerHTML = warning;
    setBootStatus("配方和商店资料暂不可用");
    return;
  }

  const [, craftRecipes, usageRecipes, gatherData, relatedQuests, shopSources] = await Promise.all([
    marketRowsPromise,
    Promise.all(craftIds.map((id) => getRecipe(id))),
    Promise.all(limitedUsageRecipeIds.map((id) => getRecipe(id))),
    Promise.all(gatherIds.map((id) => getGatheringEntry(id))),
    shouldSkipRelatedQuestSearch
      ? Promise.resolve([])
      : searchQuests(item.Name || item.Name_en || "").catch(() => []),
    getShopSources(item, gilShopIds).catch((error) => {
      console.error("读取 NPC 商店来源失败", error);
      return [];
    }),
  ]);
  if (loadToken !== state.entityLoadToken) {
    return;
  }

  const directCraftRecipes = craftRecipes
    .filter(Boolean)
    .filter((recipe) => Number(recipe.ItemResultTargetID) === item.ID);
  const indirectCraftRecipes = craftRecipes
    .filter(Boolean)
    .filter((recipe) => Number(recipe.ItemResultTargetID) !== item.ID);

  renderObtainPanel(
    item,
    gatherData.filter(Boolean),
    relatedQuests.slice(0, FETCH_LIMITS.relatedQuests),
    usageRecipes.filter(Boolean),
    usageRecipeIds.length,
    directCraftRecipes.length,
    indirectCraftRecipes,
    shopSources
  );
  renderCraftPanel(directCraftRecipes, craftRecipeIds.length, indirectCraftRecipes);
  renderUsagePanel(usageRecipes.filter(Boolean), usageRecipeIds.length, item.ID);
  setBootStatus(`已载入：${getPreferredItemName(item) || `#${item.ID}`}`);
}

export async function loadQuestPage(questId, { replace = false } = {}) {
  const loadToken = ++state.entityLoadToken;
  setBootStatus(`正在载入任务 #${questId}`);
  const quest = await getQuest(questId);
  if (loadToken !== state.entityLoadToken) {
    return;
  }
  const questChain = await getQuestChainData(quest).catch((error) => {
    debugLog(`[questChain:failed] questId=${questId} error=${error?.message || error}`);
    return { previous: [], next: [] };
  });
  if (loadToken !== state.entityLoadToken) {
    return;
  }
  updateRoute("quest", quest.ID, quest.Name, replace);
  state.currentEntity = { type: "quest", data: quest };
  state.currentWorldRows = [];
  dom.searchInput.value = quest.Name || quest.Name_en || "";

  renderQuestOverview(quest);
  renderQuestPanels(quest, questChain);
  dom.priceTableBody.innerHTML = `<tr><td colspan="7" class="table-empty">任务页不显示市场板价格</td></tr>`;
  setBootStatus(`已载入任务：${quest.Name || quest.Name_en || `#${quest.ID}`}`);
}

export async function performSearch(keyword, { replace = false } = {}) {
  keyword = String(keyword || "").trim().slice(0, MAX_SEARCH_QUERY_LENGTH);
  if (!keyword) {
    return;
  }

  setSearchButtonBusy(true);
  setLoadingState(keyword);
  const token = ++state.searchToken;
  state.entityLoadToken += 1;

  try {
    const exactAlias = resolveKnownItemAlias(keyword);
    if (exactAlias) {
      const fastResults = searchEntitiesFromKnownAlias(keyword, exactAlias);
      renderSearchResults(fastResults);
      const preferred = fastResults[0];
      dom.searchInput.value = preferred.name;
      saveSearchHistory(keyword);
      await loadItemPage(preferred.id, { replace });
      return;
    }

    const exactMatches = searchItemsFromMapping(keyword).filter((entry) =>
      [entry.Name, entry.Name_en, entry.Name_ja]
        .filter(Boolean)
        .some((name) => normalizeSearchKey(name) === normalizeSearchKey(keyword))
    );
    if (exactMatches.length === 1) {
      const preferred = mapItemsToSearchEntities(exactMatches)[0];
      renderSearchResults([preferred]);
      rememberResolvedAlias(keyword, exactMatches[0].__mappingAlias);
      dom.searchInput.value = preferred.name;
      saveSearchHistory(keyword);
      await loadItemPage(preferred.id, { replace });
      return;
    }

    const questIntent = parseQuestSearchIntent(keyword);
    if (questIntent.directQuestId) {
      await loadQuestPage(questIntent.directQuestId, { replace });
      return;
    }

    updateSearchRoute(keyword, replace);

    if (questIntent.forceQuestKeyword) {
      const forcedQuestResults = await searchQuests(questIntent.forceQuestKeyword);
      if (token !== state.searchToken) {
        return;
      }
      const mappedQuestResults = forcedQuestResults.map((entry) => ({
        type: "quest",
        id: entry.ID,
        name: entry.Name || entry.Name_en || `任务 #${entry.ID}`,
        subtitle: `${entry.JournalGenre?.Name || "任务"} · 等级 ${entry.ClassJobLevel0 || 0} · ${entry.Name_en || "无英文名"}`,
        icon: entry.Icon,
        raw: entry,
      }));
      renderSearchResults(mappedQuestResults);
      if (!mappedQuestResults.length) {
        renderQuestSearchNotFound(questIntent.forceQuestKeyword);
        return;
      }
      dom.searchInput.value = keyword;
      saveSearchHistory(keyword);
      setBootStatus(`找到 ${mappedQuestResults.length} 条任务结果，请选择准确条目`);
      renderAmbiguousSearchResult(keyword, mappedQuestResults);
      return;
    }

    const localResults = rankSearchResults(
      mapItemsToSearchEntities(searchItemsFromMapping(keyword)),
      keyword
    );
    if (localResults.length) {
      renderSearchResults(localResults);
      renderAmbiguousSearchResult(keyword, localResults);
      setBootStatus(`已找到 ${localResults.length} 条本地物品结果，正在补充任务结果`);
    }

    const results = await searchEntities(keyword, { allowDeepFallback: true });
    if (token !== state.searchToken) {
      return;
    }
    renderSearchResults(results);

    if (!results.length) {
      renderNoSearchResult(keyword);
      return;
    }

    dom.searchInput.value = keyword;
    saveSearchHistory(keyword);
    setBootStatus(`找到 ${results.length} 条相关结果，请选择准确条目`);
    renderAmbiguousSearchResult(keyword, results);
  } catch (error) {
    console.error(error);
    if (token === state.searchToken) {
      renderLoadError(error);
    }
  } finally {
    if (token === state.searchToken) {
      setSearchButtonBusy(false);
    }
  }
}

export function handleSearchInput(keyword) {
  keyword = String(keyword || "").trim().slice(0, MAX_SEARCH_QUERY_LENGTH);
  window.clearTimeout(state.searchTimer);
  const token = ++state.searchToken;
  state.entityLoadToken += 1;
  setSearchButtonBusy(false);
  if (!keyword) {
    dom.searchResults.classList.add("hidden");
    dom.searchResults.innerHTML = "";
    return;
  }

  const localResults = mapItemsToSearchEntities(searchItemsFromMapping(keyword));
  if (localResults.length) {
    renderSearchResults(rankSearchResults(localResults, keyword));
  } else {
    dom.searchResults.classList.add("hidden");
    dom.searchResults.innerHTML = "";
  }

  state.searchTimer = window.setTimeout(async () => {
    try {
      const results = await searchEntities(keyword, { allowDeepFallback: false });
      if (token !== state.searchToken) {
        return;
      }
      renderSearchResults(results);
    } catch (error) {
      console.error(error);
    }
  }, 220);
}

export async function searchEntities(keyword, { allowDeepFallback = true } = {}) {
  const cacheKey = `${keyword.trim().toLowerCase()}::${allowDeepFallback ? "deep" : "light"}`;
  if (state.caches.search.has(cacheKey)) {
    return state.caches.search.get(cacheKey);
  }

  const promise = Promise.allSettled([
    searchItems(keyword, { allowDeepFallback }),
    searchQuests(keyword),
  ]).then(([itemsResult, questsResult]) => {
    const items = itemsResult.status === "fulfilled" && Array.isArray(itemsResult.value) ? itemsResult.value : [];
    const quests = questsResult.status === "fulfilled" && Array.isArray(questsResult.value) ? questsResult.value : [];
    if (itemsResult.status === "rejected") {
      debugLog(`[searchEntities:items-failed] keyword=${keyword} error=${itemsResult.reason?.message || itemsResult.reason}`);
    }
    if (questsResult.status === "rejected") {
      debugLog(`[searchEntities:quests-failed] keyword=${keyword} error=${questsResult.reason?.message || questsResult.reason}`);
    }
    if (itemsResult.status === "rejected" && questsResult.status === "rejected") {
      throw new Error("远程物品与任务数据源均不可用，本地映射也未找到匹配结果");
    }

    const mappedItems = mapItemsToSearchEntities(items);

    const mappedQuests = quests
      .filter((entry) => Number.isSafeInteger(Number(entry?.ID)) && Number(entry.ID) > 0)
      .map((entry) => ({
        type: "quest",
        id: Number(entry.ID),
        name: entry.Name || entry.Name_en || `任务 #${entry.ID}`,
        subtitle: `${entry.JournalGenre?.Name || "任务"} · 等级 ${entry.ClassJobLevel0 || 0} · ${entry.Name_en || "无英文名"}`,
        icon: entry.Icon,
        raw: entry,
      }));

    const combined = rankSearchResults([...mappedItems, ...mappedQuests], keyword);
    if (!combined.length) {
      state.caches.search.delete(cacheKey);
    }
    return combined;
  }).catch((error) => {
    if (state.caches.search.get(cacheKey) === promise) {
      state.caches.search.delete(cacheKey);
    }
    throw error;
  });

  state.caches.search.set(cacheKey, promise);
  return promise;
}

export function searchEntitiesFromKnownAlias(keyword, exactAlias) {
  return mapItemsToSearchEntities(buildResolvedAliasItems(keyword, exactAlias));
}

export function mapItemsToSearchEntities(items) {
  return (Array.isArray(items) ? items : [])
    .filter((entry) => Number.isSafeInteger(Number(entry?.ID)) && Number(entry.ID) > 0)
    .map((entry) => ({
      type: "item",
      id: Number(entry.ID),
      name: entry.Name || entry.Name_en || `物品 #${entry.ID}`,
      subtitle: `${entry.ItemUICategory?.Name || "未分类"} · 物品等级 ${entry.LevelItem || 0} · ${entry.Name_en || "无英文名"}`,
      icon: entry.Icon,
      raw: entry,
    }));
}

export function rankSearchResults(results, keyword) {
  if (window.FF14SearchRanking?.rankSearchResults) {
    return window.FF14SearchRanking.rankSearchResults(results, keyword, SEARCH_RESULT_LIMIT);
  }
  return results
    .map((entry, index) => ({ entry, index, score: scoreSearchResult(entry, normalizeSearchKey(keyword)) }))
    .sort((left, right) => right.score - left.score || left.index - right.index)
    .slice(0, SEARCH_RESULT_LIMIT)
    .map((candidate) => candidate.entry);
}

export function scoreSearchResult(entry, normalizedKeyword) {
  const names = [
    entry.name,
    entry.raw?.Name,
    entry.raw?.Name_en,
    entry.raw?.Name_ja,
  ]
    .filter(Boolean)
    .map(normalizeSearchKey);

  let best = 0;
  for (const name of names) {
    if (!name) continue;
    if (name === normalizedKeyword) {
      best = Math.max(best, 120);
      continue;
    }
    if (name.startsWith(normalizedKeyword)) {
      best = Math.max(best, 80);
      continue;
    }
    if (name.includes(normalizedKeyword)) {
      best = Math.max(best, 50);
    }
  }

  if (entry.type === "item") {
    best += 5;
  }

  return best;
}

export function pickPreferredSearchResult(results, keyword) {
  if (!results.length) {
    return null;
  }

  const normalizedKeyword = normalizeSearchKey(keyword);
  const scored = results.map((entry, index) => ({
    entry,
    index,
    score: scoreSearchResult(entry, normalizedKeyword),
  }));

  scored.sort((left, right) => {
    if (left.score !== right.score) {
      return right.score - left.score;
    }
    return left.index - right.index;
  });

  const best = scored[0];
  if (!best) {
    return null;
  }

  return {
    entry: best.entry,
    shouldAutoOpen: best.score >= 100,
  };
}

export function renderSearchResults(results) {
  if (!results.length) {
    dom.searchResults.classList.add("hidden");
    dom.searchResults.innerHTML = "";
    return;
  }

  dom.searchResults.innerHTML = "";
  const fragment = document.createDocumentFragment();

  for (const entry of results) {
    const node = dom.resultTemplate.content.firstElementChild.cloneNode(true);
    const icon = node.querySelector(".result-item__icon");
    const name = node.querySelector(".result-item__name");
    const meta = node.querySelector(".result-item__meta");
    const typeLabel = entry.type === "quest" ? "任务" : entry.type === "wiki" ? "Wiki" : "物品";

    const iconUrl = toIconUrl(entry.icon);
    icon.style.backgroundImage = iconUrl ? `url("${iconUrl}")` : "";
    name.textContent = entry.name;
    meta.textContent = `${typeLabel} · ${entry.subtitle}`;

    node.addEventListener("click", async () => {
      window.clearTimeout(state.searchTimer);
      const selectionToken = ++state.searchToken;
      setSearchButtonBusy(false);
      dom.searchResults.classList.add("hidden");
      dom.searchInput.value = entry.name;
      try {
        if (entry.type === "quest") {
          await loadQuestPage(entry.id);
        } else if (entry.type === "wiki") {
          await openWikiSearch(entry.raw?.wikiUrl || entry.name);
        } else {
          await loadItemPage(entry.id);
        }
      } catch (error) {
        if (selectionToken !== state.searchToken) return;
        console.error(error);
        setBootStatus("条目加载失败");
        renderLoadError(error);
      }
    });

    fragment.appendChild(node);
  }

  dom.searchResults.appendChild(fragment);
  dom.searchResults.classList.remove("hidden");
}

export function renderAmbiguousSearchResult(keyword, results) {
  state.currentEntity = null;
  state.currentWorldRows = [];
  state.currentCraftRecipes = new Map();
  const topResults = results.slice(0, 8);
  const itemsMarkup = topResults.map((entry) => {
    const typeLabel = entry.type === "quest" ? "任务" : entry.type === "wiki" ? "Wiki" : "物品";
    const nameMarkup = entry.type === "wiki"
      ? `<button type="button" class="link-button" data-wiki-search="${escapeHtml(entry.raw?.wikiUrl || entry.name)}">${escapeHtml(entry.name)}</button>`
      : (renderRouteLink(entry.id, entry.name, entry.type === "quest" ? "quest" : "item") || escapeHtml(entry.name));
    return `
      <div class="ingredient">
        <span class="ingredient__name">${nameMarkup}</span>
        <span class="ingredient__amount">${escapeHtml(`${typeLabel}${entry.id ? ` #${entry.id}` : ""}`)}</span>
      </div>
    `;
  }).join("");

  const wikiButton = `
    <div class="link-row">
      <button type="button" class="link-button" data-wiki-search="${escapeHtml(keyword)}">在软件内打开国服 Wiki 搜索</button>
    </div>
  `;

  const markup = `
    <div class="notice notice--soft">
      “${escapeHtml(keyword)}” 当前命中了相关条目，但没有足够把握自动跳转到准确物品。
    </div>
    <div class="subsection">
      <h3 class="subsection__title">相关候选</h3>
      <div class="ingredient-list">${itemsMarkup}</div>
    </div>
    ${wikiButton}
  `;

  dom.itemOverview.innerHTML = wrapCard("搜索结果", "需要你确认准确条目", markup);
  dom.marketOverview.innerHTML = wrapCard("详情面板", "等待选择", `<div class="notice notice--soft">请点击上方候选条目，或直接打开软件内国服 Wiki 搜索继续确认。</div>`);
  dom.obtainPanel.innerHTML = wrapCard("获取方式", "等待选择", `<div class="notice notice--soft">选择准确物品后再显示获取方式。</div>`);
  dom.craftPanel.innerHTML = wrapCard("制作配方", "等待选择", `<div class="notice notice--soft">选择准确物品后再显示制作配方。</div>`);
  dom.usagePanel.innerHTML = wrapCard("用途", "等待选择", `<div class="notice notice--soft">选择准确物品后再显示用途。</div>`);
  dom.priceTableBody.innerHTML = `<tr><td colspan="7" class="table-empty">请先从候选列表中选择准确物品</td></tr>`;
}
// HQ / NQ market quality overrides

export function renderNoSearchResult(keyword) {
  const hostHint = window.chrome?.webview?.postMessage
    ? "已启用桌面桥接，可继续走 Wiki 兜底。"
    : "当前未检测到桌面桥接，Wiki 兜底不会生效。";
  const markup = `<div class="notice notice--warn">没有找到“${escapeHtml(keyword)}”。可以尝试中文全称、英文名、日文名；任务目前建议用“任务:66358”这种格式直接打开。<br>${escapeHtml(hostHint)}</div>`;
  dom.itemOverview.innerHTML = wrapCard("搜索结果", "未找到内容", markup);
  dom.marketOverview.innerHTML = wrapCard("详情面板", "暂无数据", markup);
  dom.obtainPanel.innerHTML = wrapCard("获取方式", "暂无数据", markup);
  dom.craftPanel.innerHTML = wrapCard("制作配方", "暂无数据", markup);
  dom.usagePanel.innerHTML = wrapCard("用途", "暂无数据", markup);
  dom.priceTableBody.innerHTML = `<tr><td colspan="7" class="table-empty">暂无数据</td></tr>`;
}

export function renderQuestSearchNotFound(keyword) {
  const markup = `<div class="notice notice--warn">没有找到任务“${escapeHtml(keyword)}”。当前公开数据源对中文任务名检索支持很弱。建议直接输入“任务:66358”这种任务 ID 格式，或者先通过物品关联任务进入任务详情。</div>`;
  dom.itemOverview.innerHTML = wrapCard("任务搜索", "未找到任务", markup);
  dom.marketOverview.innerHTML = wrapCard("任务搜索", "暂无任务结果", markup);
  dom.obtainPanel.innerHTML = wrapCard("任务搜索", "暂无任务结果", markup);
  dom.craftPanel.innerHTML = wrapCard("任务搜索", "暂无任务结果", markup);
  dom.usagePanel.innerHTML = wrapCard("任务搜索", "暂无任务结果", markup);
  dom.priceTableBody.innerHTML = `<tr><td colspan="7" class="table-empty">未找到任务</td></tr>`;
}

export function renderLoadError(error) {
  const message = escapeHtml(error?.message || String(error));
  const markup = `<div class="notice notice--warn">读取数据失败：${message}</div>`;
  dom.itemOverview.innerHTML = wrapCard("当前页面", "加载失败", markup);
  dom.marketOverview.innerHTML = wrapCard("详情面板", "加载失败", markup);
  dom.obtainPanel.innerHTML = wrapCard("获取方式", "加载失败", markup);
  dom.craftPanel.innerHTML = wrapCard("制作配方", "加载失败", markup);
  dom.usagePanel.innerHTML = wrapCard("用途", "加载失败", markup);
}

export function setLoadingState(keyword) {
  const markup = `<div class="loading">正在载入“${escapeHtml(keyword)}”的百科详情</div>`;
  dom.itemOverview.innerHTML = wrapCard("当前页面", "正在加载", markup);
  dom.marketOverview.innerHTML = wrapCard("详情面板", "正在加载", markup);
  dom.obtainPanel.innerHTML = wrapCard("获取方式", "正在加载", markup);
  dom.craftPanel.innerHTML = wrapCard("制作配方", "正在加载", markup);
  dom.usagePanel.innerHTML = wrapCard("用途", "正在加载", markup);
  dom.priceTableBody.innerHTML = `<tr><td colspan="7" class="table-empty"><span class="loading">正在载入详情</span></td></tr>`;
}

export function setSearchButtonBusy(busy) {
  dom.searchButton.disabled = Boolean(busy);
  dom.searchButton.textContent = busy ? "搜索中" : "搜索";
}

export function updateSearchRoute(keyword, replace = false) {
  const url = new URL(window.location.href);
  url.searchParams.set("q", keyword);
  url.searchParams.delete("type");
  url.searchParams.delete("id");
  url.searchParams.delete("name");

  if (replace) {
    history.replaceState({}, "", url);
  } else {
    history.pushState({}, "", url);
  }
}

export function renderObtainPanel(item, gatherData, relatedQuests, usageRecipes, usageRecipeCount, craftRecipeCount, indirectCraftRecipes, shopSources = []) {
  const gatherMarkup = item.localCatalog ? "" : gatherData.length
    ? `<div class="scroll-panel"><div class="gather-list">${gatherData.map((entry) => renderGatherCard(entry, item)).join("")}</div></div>`
    : `<div class="notice notice--soft">当前没有发现采集来源，可能是商店、任务、掉落或其他系统产出。</div>`;

  const sourceSummary = summarizeSourceLinks(item.GameContentLinks || {});
  const shopSummary = collectShopSources(item, shopSources);
  const sourceMarkup = sourceSummary.length
    ? `
      <div class="scroll-panel"><div class="source-list">
        ${sourceSummary.map((entry) => `
          <button type="button" class="source-card source-card--interactive" data-wiki-search="${escapeHtml((item.Name || item.Name_en || "") + " " + entry.label)}">
            <h3 class="source-card__title">${escapeHtml(entry.label)}</h3>
            <div class="source-card__meta">已关联 ${formatNumber(entry.count)} 条内容，点击可在软件内打开国服 Wiki 关联页。</div>
          </button>
        `).join("")}
      </div></div>
    `
    : "";

  const shopMarkup = shopSummary.length
    ? `
      <div class="subsection">
        <h3 class="subsection__title">商店 / NPC 来源</h3>
        <div class="scroll-panel"><div class="source-list">
          ${shopSummary.map((entry) => `
            <button type="button" class="source-card source-card--interactive" data-wiki-search="${escapeHtml(entry.query)}">
              <h3 class="source-card__title">${escapeHtml(entry.title)}</h3>
              <div class="source-card__meta">${escapeHtml(entry.description)}</div>
              ${entry.lines?.length ? `
                <div class="ingredient-list">
                  ${entry.lines.map((line) => `
                    <div class="ingredient">
                      <span class="ingredient__name">${escapeHtml(line.label)}</span>
                      <span class="ingredient__amount">${escapeHtml(line.value)}</span>
                    </div>
                  `).join("")}
                </div>
              ` : ""}
            </button>
          `).join("")}
        </div></div>
      </div>
    `
    : "";

  const indirectCraftMarkup = indirectCraftRecipes.length
    ? `
      <div class="subsection">
        <h3 class="subsection__title">相关制作来源</h3>
        <div class="scroll-panel"><div class="source-list">
          ${indirectCraftRecipes.map((recipe) => `
            <button type="button" class="source-card source-card--interactive" data-wiki-search="${escapeHtml(recipe.ItemResult?.Name || recipe.Name || "")}">
              <h3 class="source-card__title">${escapeHtml(recipe.ItemResult?.Name || recipe.Name || `配方 #${recipe.ID}`)}</h3>
              <div class="source-card__meta">这个配方的直接产物不是当前物品，而是包含当前物品的相关成品或容器，所以不再归类为“直接制作”。</div>
            </button>
          `).join("")}
        </div></div>
      </div>
    `
    : "";

  const questMarkup = relatedQuests.length
    ? `
      <div class="subsection">
        <h3 class="subsection__title">相关任务</h3>
        <div class="scroll-panel"><div class="usage-grid">
          ${relatedQuests.map((quest) => renderQuestReferenceCard(quest)).join("")}
        </div></div>
      </div>
    `
    : "";

  const usagePreviewMarkup = usageRecipes.length
    ? `
      <div class="subsection">
        <h3 class="subsection__title">用途配方</h3>
        <div class="scroll-panel"><div class="usage-grid">
          ${usageRecipes.slice(0, FETCH_LIMITS.usageRecipes).map((recipe) => renderUsageCard(recipe, item.ID)).join("")}
        </div></div>
        ${usageRecipeCount > usageRecipes.length ? `<div class="notice notice--soft">当前已稳定加载前 ${usageRecipes.length} 条用途配方。剩余更多关联内容可点击上方卡片在软件内 Wiki 中继续查看。</div>` : ""}
      </div>
    `
    : "";

  const header = `
    <div class="obtain-tags">
      <span class="tag">产出配方 ${craftRecipeCount}</span>
      <span class="tag">用途配方 ${usageRecipeCount}</span>
      ${item.localCatalog ? "" : `<span class="tag">采集条目 ${gatherData.length}</span>`}
      <span class="tag">商店来源 ${shopSummary.length}</span>
      ${item.localCatalog ? "" : `<span class="tag">相关任务 ${relatedQuests.length}</span>`}
    </div>
  `;

  dom.obtainPanel.innerHTML = wrapCard("获取方式", "如何获得", `${header}${item.localCatalog ? '<p>本地资料包含制作与普通商店信息。采集、任务及其他来源请查看国服 Wiki。</p>' : ""}${gatherMarkup}${shopMarkup}${usagePreviewMarkup}${indirectCraftMarkup}${sourceMarkup}${questMarkup}`);
}

export function renderCraftPanel(recipes, totalCount, indirectCraftRecipes) {
  state.currentCraftRecipes = new Map();
  if (!recipes.length) {
    const hint = indirectCraftRecipes.length
      ? "已发现相关成品/武具箱配方，但它们的直接产物不是当前物品本体，因此未作为直接制作显示。"
      : "该物品当前没有可直接读取到的产出配方。";
    dom.craftPanel.innerHTML = wrapCard("制作配方", "如何制作", `<div class="notice notice--soft">${hint}</div>`);
    return;
  }

  const header = totalCount > recipes.length
    ? `<div class="notice notice--soft">共发现 ${totalCount} 条产出配方，当前展示前 ${recipes.length} 条。</div>`
    : "";

  for (const recipe of recipes) {
    state.currentCraftRecipes.set(Number(recipe.ID), recipe);
  }
  dom.craftPanel.innerHTML = wrapCard("制作配方", "如何制作", `${header}<div class="recipe-list">${recipes.map((recipe) => renderRecipeCard(recipe)).join("")}</div>`);
}

export function renderUsagePanel(recipes, totalCount, currentItemId) {
  if (!recipes.length) {
    dom.usagePanel.innerHTML = wrapCard("用途", "可用于哪些配方", `<div class="notice notice--soft">当前没有读取到该物品作为材料的配方。</div>`);
    return;
  }

  const header = totalCount > recipes.length
    ? `<div class="notice notice--soft">共发现 ${totalCount} 条用途配方。为保证稳定性，当前展示前 ${recipes.length} 条，其余可通过软件内 Wiki 继续查看。</div>`
    : "";

  dom.usagePanel.innerHTML = wrapCard("用途", "可用于哪些配方", `
    ${header}
    <div class="scroll-panel"><div class="usage-grid">
      ${recipes.map((recipe) => renderUsageCard(recipe, currentItemId)).join("")}
    </div></div>
  `);
}

export function renderGatherCard(data, item) {
  const entry = data.entry;
  const locationLines = [];

  for (const base of data.bases || []) {
    const points = (base.points || []).map((point) => {
      const zoneName = point.TerritoryType?.PlaceName?.Name || point.TerritoryType?.Map?.PlaceName?.Name || "";
      const placeName = point.PlaceName?.Name || "未知地点";
      return zoneName ? `${zoneName} / ${placeName}` : placeName;
    });
    const uniquePoints = [...new Set(points.filter(Boolean))];
    locationLines.push(`${base.GatheringType?.Name || "采集"} · 采集等级 ${base.GatheringLevel || "-"}${uniquePoints.length ? ` · ${uniquePoints.join("、")}` : ""}`);
  }

  return `
    <button type="button" class="gather-card gather-card--interactive" data-wiki-search="${escapeHtml((item?.Name || entry.Item?.Name || "") + " 采集")}">
      <div class="gather-card__header">
        <div>
          <h3 class="gather-card__name">${escapeHtml(entry.Item?.Name || "采集来源")}</h3>
          <div class="gather-card__meta">
            采集等级 ${escapeHtml(entry.GatheringItemLevel?.GatheringItemLevel || "-")}
            ${entry.IsHidden ? " · 隐藏采集" : ""}
            ${entry.PerceptionReq ? ` · 识别力需求 ${escapeHtml(entry.PerceptionReq)}` : ""}
          </div>
        </div>
      </div>
      <div class="ingredient-list">
        ${(locationLines.length ? locationLines : ["暂无更详细地点"]).map((line) => `
          <div class="ingredient">
            <span class="ingredient__name">${escapeHtml(line)}</span>
          </div>
        `).join("")}
      </div>
    </button>
  `;
}

export function renderRecipeCard(recipe) {
  const ingredients = collectRecipeIngredients(recipe);
  const resultName = recipe.ItemResult?.Name || recipe.Name || `配方 #${recipe.ID}`;
  const craftName = recipe.CraftType?.Name || "制作";
  const level = recipe.RecipeLevelTable?.ClassJobLevel || "-";
  const resultLink = renderRouteLink(recipe.ItemResultTargetID, resultName, "item");
  const recipeId = Number(recipe.ID || 0);
  const scopeOptions = getRecipeProfitScopeOptions();
  const defaultScopeValue = getDefaultRecipeProfitScopeValue();

  return `
    <div class="recipe-card">
      <div class="recipe-card__header">
        <div class="recipe-card__title">
          <div class="recipe-card__icon"${renderBackgroundIconStyle(recipe.ItemResult?.Icon)}></div>
          <div>
            <h3 class="recipe-card__name">${resultLink || escapeHtml(resultName)}</h3>
            <div class="recipe-card__meta">${escapeHtml(craftName)} · 生产等级 ${escapeHtml(level)} · 产出 ${escapeHtml(recipe.AmountResult || 1)}</div>
          </div>
        </div>
        <div class="recipe-profit-actions">
          <label class="profit-scope-field">
            <span>区服</span>
            <select data-profit-scope-recipe-id="${recipeId}" aria-label="${escapeHtml(resultName)} 利润计算区服">
              ${scopeOptions.map((entry) => `<option value="${escapeHtml(entry.value)}"${entry.value === defaultScopeValue ? " selected" : ""}>${escapeHtml(entry.label)}</option>`).join("")}
            </select>
          </label>
          <button type="button" class="link-button recipe-profit-button" data-profit-recipe-id="${recipeId}">计算利润</button>
        </div>
      </div>
      <div class="ingredient-list">
        ${ingredients.map((ingredient) => `
          <div class="ingredient">
            <span class="ingredient__name">${renderRouteLink(ingredient.itemId, ingredient.name, "item") || escapeHtml(ingredient.name)}</span>
            <span class="ingredient__amount">x${ingredient.amount}</span>
          </div>
        `).join("")}
      </div>
      <div class="recipe-profit-panel" id="recipe-profit-${recipeId}">
        <div class="notice notice--soft">点击“计算利润”后再读取材料价格并计算成本。</div>
      </div>
    </div>
  `;
}

export function renderUsageCard(recipe, currentItemId) {
  const resultName = recipe.ItemResult?.Name || recipe.Name || `配方 #${recipe.ID}`;
  const craftName = recipe.CraftType?.Name || "制作";
  const level = recipe.RecipeLevelTable?.ClassJobLevel || "-";
  const usedAmount = collectRecipeIngredients(recipe)
    .filter((entry) => entry.itemId === currentItemId)
    .reduce((sum, entry) => sum + entry.amount, 0);

  return `
    <div class="usage-result">
      <div class="usage-result__header">
        <div class="usage-result__icon"${renderBackgroundIconStyle(recipe.ItemResult?.Icon)}></div>
        <div class="usage-result__body">
          <div class="usage-result__name">${renderRouteLink(recipe.ItemResultTargetID, resultName, "item") || escapeHtml(resultName)}</div>
          <div class="usage-result__meta">${escapeHtml(craftName)} · 生产等级 ${escapeHtml(level)}</div>
          <div class="usage-result__footer">当前物品消耗数量：x${usedAmount || "-"}</div>
        </div>
      </div>
    </div>
  `;
}

export async function getGatheringEntry(gatheringItemId) {
  gatheringItemId = Number(gatheringItemId);
  if (!Number.isSafeInteger(gatheringItemId) || gatheringItemId <= 0) {
    return null;
  }
  if (!state.caches.gatherItem.has(gatheringItemId)) {
    const url = `${ENCYCLOPEDIA_API}/gatheringitem/${gatheringItemId}?language=chs`;
    const promise = fetchJson(url).catch(() => {
      if (state.caches.gatherItem.get(gatheringItemId) === promise) state.caches.gatherItem.delete(gatheringItemId);
      return null;
    });
    state.caches.gatherItem.set(gatheringItemId, promise);
  }

  const entry = await state.caches.gatherItem.get(gatheringItemId);
  if (!entry) {
    return null;
  }

  const baseIds = uniqueNumbers(flattenLinkObject(entry.GameContentLinks?.GatheringPointBase, /^Item/)).slice(0, FETCH_LIMITS.gatherItems);
  const bases = await Promise.all(baseIds.map((id) => getGatheringBase(id)));
  return { entry, bases: bases.filter(Boolean) };
}

export async function getGatheringBase(baseId) {
  baseId = Number(baseId);
  if (!Number.isSafeInteger(baseId) || baseId <= 0) {
    return null;
  }
  if (!state.caches.gatherBase.has(baseId)) {
    const url = `${ENCYCLOPEDIA_API}/gatheringpointbase/${baseId}?language=chs`;
    const promise = fetchJson(url).catch(() => {
      if (state.caches.gatherBase.get(baseId) === promise) state.caches.gatherBase.delete(baseId);
      return null;
    });
    state.caches.gatherBase.set(baseId, promise);
  }

  const base = await state.caches.gatherBase.get(baseId);
  if (!base) {
    return null;
  }

  const pointIds = uniqueNumbers(flattenLinkValues(base.GameContentLinks?.GatheringPoint?.GatheringPointBase)).slice(0, 24);
  const points = await Promise.all(pointIds.map((id) => getGatheringPoint(id)));
  return { ...base, points: points.filter(Boolean) };
}

export async function getGatheringPoint(pointId) {
  pointId = Number(pointId);
  if (!Number.isSafeInteger(pointId) || pointId <= 0) {
    return null;
  }
  if (!state.caches.gatherPoint.has(pointId)) {
    const url = `${ENCYCLOPEDIA_API}/gatheringpoint/${pointId}?language=chs`;
    const promise = fetchJson(url).catch(() => {
      if (state.caches.gatherPoint.get(pointId) === promise) state.caches.gatherPoint.delete(pointId);
      return null;
    });
    state.caches.gatherPoint.set(pointId, promise);
  }
  return state.caches.gatherPoint.get(pointId);
}

export async function getRecipe(recipeId) {
  recipeId = Number(recipeId);
  if (!Number.isSafeInteger(recipeId) || recipeId <= 0) {
    return null;
  }
  if (!state.caches.recipe.has(recipeId)) {
    const columns = encodeURIComponent(recipeColumns.join(","));
    const url = `${ENCYCLOPEDIA_API}/recipe/${recipeId}?language=chs&columns=${columns}`;
    const promise = fetchJson(url).then((payload) => {
      const returnedId = Number(payload?.ID);
      if (!Number.isSafeInteger(returnedId) || returnedId !== recipeId) {
        throw new Error(`配方 #${recipeId} 的数据格式无效`);
      }
      return payload;
    }).catch(() => {
      if (state.caches.recipe.get(recipeId) === promise) state.caches.recipe.delete(recipeId);
      return null;
    });
    state.caches.recipe.set(recipeId, promise);
  }
  return state.caches.recipe.get(recipeId);
}

export function renderItemOverview(item) {
  const itemName = getPreferredItemName(item) || `#${item.ID}`;
  const iconMarkup = renderOverviewIcon(item.Icon, itemName);
  const patch = item.GamePatch?.Name || (item.Patch ? `Patch ${item.Patch}` : "未知版本");
  const tags = [
    item.ItemUICategory?.Name ? `<span class="tag">${escapeHtml(item.ItemUICategory.Name)}</span>` : "",
    `<span class="tag">物品等级 ${escapeHtml(item.LevelItem || 0)}</span>`,
    `<span class="tag">${item.CanBeHq === true ? "可 HQ" : item.CanBeHq === false ? "普通品质" : "品质信息待确认"}</span>`,
    `<span class="tag">${item.IsUntradable ? "不可交易" : "可交易"}</span>`,
    `<span class="tag">${escapeHtml(patch)}</span>`,
  ].filter(Boolean).join("");

  const markup = `
    <div class="overview">
      <div class="overview__icon">
        ${iconMarkup}
      </div>
      <div class="overview__meta">
        <div class="overview__title">
          <h3>${escapeHtml(itemName)}</h3>
          <span class="overview__subtitle">${escapeHtml(item.Name_en || "无英文名")} / ${escapeHtml(item.Name_ja || "无日文名")}</span>
        </div>
        <div class="tag-row">${tags}</div>
        <p class="overview__description">${escapeHtml(item.Description || "暂无物品描述。")}</p>
        <div class="link-row">
          <a class="link-button" href="?type=item&id=${encodeURIComponent(item.ID)}&name=${encodeURIComponent(itemName)}">当前物品详情</a>
          ${renderExternalButton(`https://universalis.app/market/${item.ID}`, "打开市场板")}
          ${renderWikiOpenButton(buildWikiSearchUrl(itemName))}
        </div>
      </div>
    </div>
  `;

  dom.itemOverview.innerHTML = wrapCard("物品详情", itemName, markup);
}
