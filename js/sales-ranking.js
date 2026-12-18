import { MARKET_API, SALES_RANKING_STORAGE_KEY, SALES_RANKING_LIMIT, SALES_RANKING_BATCH_SIZE, SALES_RANKING_CONCURRENCY, SALES_RANKING_BATCH_TIMEOUT_MS, SALES_RANKING_CACHE_TTL_MS, SALES_RANKING_STORAGE_TTL_MS } from "./state.js";
import { loadItemMapping, getItem, getItemAliasMeta, getPreferredItemName, getPreferredItemNameById } from "./item-mapping.js";
import { getWorldNameById, uploadAge } from "./market.js";
import { fetchJson, runWithConcurrency } from "./net.js";
import { getCalculationApi } from "./recipe-profit.js";
import { dom, state } from "./state.js";
import { chunkArray, escapeHtml, formatNumber, formatPrice, formatTime, uniqueNumbers } from "./utils.js";
import { getRankingIconFallbackUrls, renderRouteLink, resolveRankingIconUrl } from "./wiki.js";

export function getSalesRankingScope() {
  const rawValue = dom.salesRankingScope?.value || state.salesRankingScope || "region:中国";
  const [type, ...nameParts] = String(rawValue).split(":");
  const name = nameParts.join(":") || "中国";
  if (type === "world") {
    const world = state.worlds.find((entry) => entry.name === name);
    return {
      type,
      value: rawValue,
      name,
      apiName: name,
      scopeLevel: "world",
      scopeWorldId: Number(world?.id || 0) || null,
    };
  }
  if (type === "dc") {
    return {
      type,
      value: rawValue,
      name,
      apiName: name,
      scopeLevel: "dc",
      scopeWorldId: null,
    };
  }
  return {
    type: "region",
    value: "region:中国",
    name: "中国",
    apiName: "中国",
    scopeLevel: "region",
    scopeWorldId: null,
  };
}

export function renderSalesRankingLoading(scope, processed, total) {
  const progress = total > 0 ? `（${formatNumber(processed)} / ${formatNumber(total)}）` : "";
  dom.salesRankingStatus.innerHTML = `<div class="loading">正在读取 ${escapeHtml(scope.name)} 销售排行 ${progress}</div>`;
  dom.salesRankingSummary.innerHTML = "";
  dom.salesRankingTableBody.innerHTML = `<tr><td colspan="7" class="table-empty">排行数据加载中</td></tr>`;
}

export function renderSalesRankingError(error) {
  const message = escapeHtml(error?.message || String(error || "未知错误"));
  dom.salesRankingStatus.innerHTML = `<div class="notice notice--warn">销售排行读取失败：${message}</div>`;
  dom.salesRankingSummary.innerHTML = "";
  dom.salesRankingTableBody.innerHTML = `<tr><td colspan="7" class="table-empty">接口异常，暂时无法展示排行</td></tr>`;
}

export function renderSalesRankingTabs() {
  dom.salesRankingTabs?.querySelectorAll("[data-sales-ranking-mode]").forEach((button) => {
    const isActive = button.getAttribute("data-sales-ranking-mode") === state.salesRankingMode;
    button.classList.toggle("is-active", isActive);
    button.setAttribute("aria-pressed", isActive ? "true" : "false");
  });
}

export async function loadSalesRanking() {
  const calc = getCalculationApi();
  if (!calc) {
    renderSalesRankingError(new Error("缺少市场计算模块"));
    return;
  }

  const scope = getSalesRankingScope();
  state.salesRankingScope = scope.value;
  const token = ++state.salesRankingToken;
  dom.salesRankingButton.disabled = true;
  renderSalesRankingLoading(scope, 0, 0);
  const preview = getCachedSalesRanking(scope);
  if (preview) {
    state.currentSalesRanking = preview.ranking;
    renderSalesRankingResult(preview.ranking, { isCachePreview: true, refreshing: true });
  }

  try {
    await loadItemMapping();
    if (token !== state.salesRankingToken) return;
    const ranking = await getSalesRanking(scope, (processed, total) => {
      if (token === state.salesRankingToken && !preview) {
        renderSalesRankingLoading(scope, processed, total);
      }
    }, { forceRefresh: true, token });
    if (token !== state.salesRankingToken) {
      return;
    }
    state.currentSalesRanking = ranking;
    renderSalesRankingResult(ranking);
  } catch (error) {
    if (token === state.salesRankingToken) {
      console.error("销售排行读取失败", error);
      if (preview) {
        state.currentSalesRanking = preview.ranking;
        renderSalesRankingResult(preview.ranking, { isCachePreview: true, refreshFailed: true, error });
      } else {
        renderSalesRankingError(error);
      }
    }
  } finally {
    if (token === state.salesRankingToken) {
      dom.salesRankingButton.disabled = false;
    }
  }
}

export async function getSalesRanking(scope, onProgress, options = {}) {
  const now = Date.now();
  const cacheKey = getSalesRankingCacheKey(scope);
  if (!options.forceRefresh) {
    const cached = getCachedSalesRanking(scope, now);
    if (cached && cached.source === "memory") {
      return cached.ranking;
    }
  }

  const marketableIds = await getMarketableItemIds();
  const mappedMarketableIds = marketableIds.filter((itemId) => state.itemMappingById?.has(itemId));
  const targetIds = mappedMarketableIds.length ? mappedMarketableIds : marketableIds;
  if (!targetIds.length) {
    throw new Error("Universalis 未返回可交易物品列表");
  }
  const allResults = [];
  const failedBatches = [];
  const batches = chunkArray(targetIds, SALES_RANKING_BATCH_SIZE);
  let processed = 0;
  onProgress?.(processed, targetIds.length);

  await runWithConcurrency(batches, SALES_RANKING_CONCURRENCY, async (batch) => {
    const missing = new Set(batch);
    for (let attempt = 0; attempt < 2 && missing.size; attempt++) {
      if (options.token != null && options.token !== state.salesRankingToken) return;
      try {
        const payload = await fetchAggregatedMarket(scope.apiName, [...missing], {
          timeoutMs: SALES_RANKING_BATCH_TIMEOUT_MS,
        });
        if (!Array.isArray(payload?.results)) throw new Error("销售聚合数据格式无效");
        for (const row of payload.results) {
          if (missing.delete(Number(row?.itemId ?? row?.itemID))) allResults.push(row);
        }
      } catch (error) {
        console.error("销售排行批次读取失败", error);
      }
    }
    if (missing.size) failedBatches.push([...missing]);
    processed += batch.length;
    onProgress?.(processed, targetIds.length);
  });

  if (options.token != null && options.token !== state.salesRankingToken) return null;
  if (!allResults.length) {
    throw new Error("Universalis 销售排行请求全部失败");
  }

  const calc = getCalculationApi();
  const ranking = calc.buildSalesRanking(allResults, (itemId) => state.itemMappingById?.get(Number(itemId)), {
    limit: SALES_RANKING_LIMIT,
    scopeLevel: scope.scopeLevel,
    scopeType: scope.type,
    scopeName: scope.name,
    scopeWorldId: scope.scopeWorldId,
    worldNameResolver: getWorldNameById,
    generatedAt: now,
  });
  ranking.requestedItemCount = targetIds.length;
  ranking.loadedItemCount = allResults.length;
  ranking.failedBatchCount = failedBatches.length;
  ranking.rowCount = ranking.rows.length;
  await hydrateSalesRankingNames(ranking);
  if (!failedBatches.length) {
    state.caches.salesRanking.set(cacheKey, { loadedAt: now, ranking });
    saveSalesRankingStorageCache(cacheKey, now, ranking);
  }
  return ranking;
}

export async function hydrateSalesRankingNames(ranking) {
  const rows = [
    ...(ranking?.byPrice || []),
    ...(ranking?.byQuantity || []),
    ranking?.topSoldItem,
    ranking?.highestPriceItem,
  ].filter(Boolean);
  const missingIds = uniqueNumbers(rows
    .filter((row) => needsRankingNameHydration(row))
    .map((row) => Number(row.itemId || 0))
    .filter((itemId) => itemId > 0))
    .slice(0, SALES_RANKING_LIMIT * 2);

  if (!missingIds.length) {
    return;
  }

  await runWithConcurrency(missingIds, 6, async (itemId) => {
    const item = await getItem(itemId).catch(() => null);
    const name = getPreferredItemName(item);
    if (!name || isFallbackRankingName(name, itemId)) {
      return;
    }
    const aliasMeta = getItemAliasMeta(itemId);
    state.resolvedAliases.set(itemId, {
      preferredName: name,
      preferredEnglishName: item?.Name_en || aliasMeta?.preferredEnglishName || aliasMeta?.englishName || "",
      preferredDescription: item?.Description || aliasMeta?.preferredDescription || aliasMeta?.description || "",
      icon: item?.Icon || aliasMeta?.icon || "",
      fast: true,
    });
  });
}

export function needsRankingNameHydration(row) {
  const itemId = Number(row?.itemId || 0);
  if (!itemId) {
    return false;
  }
  return isFallbackRankingName(row?.itemName, itemId) && !getPreferredItemNameById(itemId, "");
}

export function getSalesRankingCacheKey(scope) {
  return `${scope.value}|${state.itemMappingEntries?.length || 0}`;
}

export function getCachedSalesRanking(scope, now = Date.now()) {
  const cacheKey = getSalesRankingCacheKey(scope);
  const cached = state.caches.salesRanking.get(cacheKey);
  if (cached && now - cached.loadedAt < SALES_RANKING_CACHE_TTL_MS) {
    return { ...cached, source: "memory" };
  }
  const stored = loadSalesRankingStorageCache(cacheKey, now);
  if (stored) {
    state.caches.salesRanking.set(cacheKey, { loadedAt: stored.loadedAt, ranking: stored.ranking });
    return { ...stored, source: "storage" };
  }
  return null;
}

export function loadSalesRankingStorageCache(cacheKey, now = Date.now()) {
  try {
    const raw = localStorage.getItem(SALES_RANKING_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw);
    const entry = parsed?.[cacheKey];
    if (!entry?.ranking || !Number.isFinite(Number(entry.loadedAt))) {
      return null;
    }
    if (now - Number(entry.loadedAt) > SALES_RANKING_STORAGE_TTL_MS) {
      return null;
    }
    return { loadedAt: Number(entry.loadedAt), ranking: entry.ranking };
  } catch {
    return null;
  }
}

export function saveSalesRankingStorageCache(cacheKey, loadedAt, ranking) {
  try {
    const raw = localStorage.getItem(SALES_RANKING_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    const next = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    next[cacheKey] = { loadedAt, ranking: toCompactSalesRanking(ranking) };
    const entries = Object.entries(next)
      .filter(([, entry]) => loadedAt - Number(entry?.loadedAt || 0) <= SALES_RANKING_STORAGE_TTL_MS)
      .sort((left, right) => Number(right[1]?.loadedAt || 0) - Number(left[1]?.loadedAt || 0))
      .slice(0, 8);
    localStorage.setItem(SALES_RANKING_STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // ignore storage failures
  }
}

export function toCompactSalesRanking(ranking) {
  return {
    byQuantity: compactRankingRows(ranking?.byQuantity),
    byPrice: compactRankingRows(ranking?.byPrice),
    topSoldItem: compactRankingRow(ranking?.topSoldItem),
    highestPriceItem: compactRankingRow(ranking?.highestPriceItem),
    limit: ranking?.limit || SALES_RANKING_LIMIT,
    scopeName: ranking?.scopeName || "",
    scopeType: ranking?.scopeType || "",
    generatedAt: ranking?.generatedAt || Date.now(),
    requestedItemCount: ranking?.requestedItemCount || 0,
    loadedItemCount: ranking?.loadedItemCount || 0,
    failedBatchCount: ranking?.failedBatchCount || 0,
    rowCount: ranking?.rowCount ?? ranking?.rows?.length ?? 0,
    rows: [],
  };
}

export function compactRankingRows(rows) {
  return Array.isArray(rows) ? rows.map(compactRankingRow).filter(Boolean) : [];
}

export function compactRankingRow(row) {
  if (!row) {
    return null;
  }
  return {
    itemId: row.itemId,
    itemName: getRankingDisplayName(row),
    icon: getRankingIcon(row),
    currentPrice: row.currentPrice,
    saleQuantity: row.saleQuantity,
    averageSalePrice: row.averageSalePrice,
    salesAmount: row.salesAmount,
    scopeName: row.scopeName,
    worldName: row.worldName,
    updatedAt: row.updatedAt,
  };
}

export async function getMarketableItemIds() {
  if (state.caches.marketableItems) {
    return state.caches.marketableItems;
  }
  const promise = fetchJson(`${MARKET_API}/marketable`)
    .then((payload) => {
      if (!Array.isArray(payload)) {
        throw new Error("Universalis 可交易物品数据格式无效");
      }
      const itemIds = payload
        .map(Number)
        .filter((itemId) => Number.isSafeInteger(itemId) && itemId > 0);
      if (!itemIds.length) {
        throw new Error("Universalis 未返回可交易物品列表");
      }
      return [...new Set(itemIds)];
    })
    .catch((error) => {
      if (state.caches.marketableItems === promise) {
        state.caches.marketableItems = null;
      }
      throw error;
    });
  state.caches.marketableItems = promise;
  return promise;
}

let nextRequestAt = 0;

export async function fetchAggregatedMarket(scopeName, itemIds, options = {}) {
  const idText = itemIds.map(Number).filter(Boolean).join(",");
  if (!idText) {
    return { results: [], failedItems: [] };
  }
  // Space requests across workers and retries to stay below the API limit.
  const now = Date.now();
  const wait = Math.max(0, nextRequestAt - now);
  nextRequestAt = now + wait + 65;
  if (wait) await new Promise(resolve => setTimeout(resolve, wait));
  return fetchJson(`${MARKET_API}/aggregated/${encodeURIComponent(scopeName)}/${encodeURIComponent(idText)}`, {
    timeoutMs: options.timeoutMs,
  });
}

export function renderSalesRankingResult(ranking, options = {}) {
  renderSalesRankingTabs();
  const scopeName = ranking?.scopeName || getSalesRankingScope().name;
  const rowCount = ranking?.rowCount ?? ranking?.rows?.length ?? 0;
  const topSoldItem = ranking?.topSoldItem;
  const highestPriceItem = ranking?.highestPriceItem;
  const topSoldItemName = getRankingDisplayName(topSoldItem);
  const highestPriceItemName = getRankingDisplayName(highestPriceItem);
  const updatedText = formatTime(ranking?.generatedAt);
  const refreshText = options.isCachePreview
    ? (options.refreshFailed
      ? `当前显示 ${updatedText} 的本地缓存，最新刷新失败：${escapeHtml(options.error?.message || String(options.error || "未知错误"))}。`
      : `当前先显示 ${updatedText} 的本地缓存，正在后台刷新最新数据。`)
    : "";
  const loadSummary = options.isCachePreview
    ? refreshText
    : ranking?.failedBatchCount > 0
    ? `已载入 ${formatNumber(ranking.loadedItemCount)} / ${formatNumber(ranking.requestedItemCount)} 个物品，仍缺 ${formatNumber(ranking.requestedItemCount - ranking.loadedItemCount)} 个，当前结果为部分数据。`
    : `已载入 ${formatNumber(ranking.loadedItemCount || rowCount)} 条返回数据。`;
  dom.salesRankingStatus.innerHTML = `<div class="notice notice--soft">已载入 ${escapeHtml(scopeName)} 销售排行，默认展示前 ${ranking?.limit || SALES_RANKING_LIMIT} 名。${loadSummary}</div>`;
  dom.salesRankingSummary.innerHTML = `
    <div class="market-overview-grid ranking-summary-grid">
      <div class="metric-card">
        <div class="metric-card__label">当前服务器卖得最多</div>
        <div class="metric-card__value">${topSoldItem ? escapeHtml(topSoldItemName) : "暂无"}</div>
        <div class="metric-card__detail">${topSoldItem ? `${formatNumber(Math.round(topSoldItem.saleQuantity))} / 日` : "当前范围没有读取到销量数据。"}</div>
      </div>
      <div class="metric-card">
        <div class="metric-card__label">当前服务器价格最高</div>
        <div class="metric-card__value">${highestPriceItem ? escapeHtml(highestPriceItemName) : "暂无"}</div>
        <div class="metric-card__detail">${highestPriceItem ? formatPrice(highestPriceItem.currentPrice) : "当前范围没有读取到上架价格。"}</div>
      </div>
      <div class="metric-card">
        <div class="metric-card__label">参与排行物品</div>
        <div class="metric-card__value">${formatNumber(rowCount)}</div>
        <div class="metric-card__detail">仅统计本地映射表可识别且接口返回销售或价格数据的物品。</div>
      </div>
      <div class="metric-card">
        <div class="metric-card__label">更新时间</div>
        <div class="metric-card__value">${escapeHtml(updatedText)}</div>
        <div class="metric-card__detail">缓存仅作快速预览，点击加载会继续刷新最新数据。</div>
      </div>
    </div>
  `;
  renderSalesRankingTable();
}

export function getActiveSalesRankingRows() {
  const ranking = state.currentSalesRanking;
  if (!ranking) {
    return [];
  }
  if (state.salesRankingMode === "quantity") {
    return ranking.byQuantity || [];
  }
  return ranking.byPrice || [];
}

export function renderSalesRankingTable() {
  if (!dom.salesRankingTableBody) {
    return;
  }
  const rows = getActiveSalesRankingRows();
  if (!state.currentSalesRanking) {
    renderSalesRankingTabs();
    return;
  }
  if (!rows.length) {
    dom.salesRankingTableBody.innerHTML = `<tr><td colspan="7" class="table-empty">当前范围暂无可排序的销售数据</td></tr>`;
    return;
  }
  dom.salesRankingTableBody.innerHTML = rows.map((row, index) => {
    const displayName = getRankingDisplayName(row);
    const iconUrl = resolveRankingIconUrl(getRankingIcon(row));
    const fallbackIconUrls = getRankingIconFallbackUrls(row, iconUrl);
    const fallbackAttr = fallbackIconUrls.length ? ` data-fallback-srcs="${escapeHtml(JSON.stringify(fallbackIconUrls))}"` : "";
    return `
      <tr>
        <td>${index + 1}</td>
        <td>
          <div class="ranking-item">
            <span class="ranking-item__icon">${iconUrl ? `<img src="${escapeHtml(iconUrl)}"${fallbackAttr} alt="${escapeHtml(displayName)}" loading="eager" decoding="async" referrerpolicy="no-referrer" onerror="handleRankingIconError(this)">` : ""}</span>
            <span>${renderRouteLink(row.itemId, displayName, "item") || escapeHtml(displayName)}</span>
          </div>
        </td>
        <td>${escapeHtml(row.scopeName || getSalesRankingScope().name)}</td>
        <td>${row.currentPrice == null ? "暂无" : formatPrice(row.currentPrice)}</td>
        <td>${formatNumber(Math.round(row.saleQuantity || 0))}</td>
        <td>${row.averageSalePrice == null ? "暂无" : formatPrice(Math.round(row.averageSalePrice))}</td>
        <td title="${formatTime(row.updatedAt)}">${row.currentPrice == null ? formatTime(row.updatedAt) : uploadAge(row.updatedAt)}</td>
      </tr>
    `;
  }).join("");
}

export function getRankingDisplayName(row) {
  const itemId = Number(row?.itemId || 0);
  const fallback = String(row?.itemName || "").trim();
  if (!itemId) {
    return fallback;
  }
  const preferred = getPreferredItemNameById(itemId, "");
  if (preferred) {
    return preferred;
  }
  return fallback || `Item #${itemId}`;
}

export function isFallbackRankingName(name, itemId) {
  const text = String(name || "").trim();
  if (!text) {
    return true;
  }
  const id = Number(itemId || 0);
  if (!id) {
    return false;
  }
  return new RegExp(`^(?:item\\s*#?|#|物品\\s*#?)\\s*${id}$`, "i").test(text);
}

export function getRankingIcon(row) {
  const itemId = Number(row?.itemId || 0);
  const aliasMeta = itemId ? getItemAliasMeta(itemId) : null;
  return String(aliasMeta?.icon || aliasMeta?.iconUrl || aliasMeta?.IconUrl || aliasMeta?.iconPath || aliasMeta?.IconPath || row?.icon || "");
}

export function handleRankingIconError(image) {
  if (!(image instanceof HTMLImageElement)) {
    return;
  }

  let fallbacks = [];
  try {
    const parsed = JSON.parse(image.dataset.fallbackSrcs || "[]");
    if (Array.isArray(parsed)) {
      fallbacks = parsed.map(String).filter(Boolean);
    }
  } catch {
    fallbacks = [];
  }

  const current = image.currentSrc || image.src;
  const nextIndex = fallbacks.findIndex((url) => url && url !== current);
  if (nextIndex >= 0) {
    const nextUrl = fallbacks[nextIndex];
    image.dataset.fallbackSrcs = JSON.stringify(fallbacks.slice(nextIndex + 1));
    image.src = nextUrl;
    return;
  }

  image.classList.add("is-hidden");
}

window.handleRankingIconError = handleRankingIconError;
