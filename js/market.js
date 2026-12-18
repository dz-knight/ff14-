import { MARKET_API, CN_REGION_NAME, SALES_RANKING_LIMIT, MARKET_CACHE_TTL_MS, DEFAULT_FETCH_TIMEOUT_MS } from "./state.js";
import { getPreferredItemName } from "./item-mapping.js";
import { fetchJson } from "./net.js";
import { getSalesRankingScope, renderSalesRankingTabs } from "./sales-ranking.js";
import { dom, state } from "./state.js";
import { escapeHtml, formatNumber, formatPrice, formatTime, wrapCard } from "./utils.js";

export async function loadMarketMetadata() {
  const [worldsResponse, dataCentersResponse] = await Promise.all([
    fetchJson(`${MARKET_API}/worlds`, { timeoutMs: DEFAULT_FETCH_TIMEOUT_MS }),
    fetchJson(`${MARKET_API}/data-centers`, { timeoutMs: DEFAULT_FETCH_TIMEOUT_MS }),
  ]);

  if (!Array.isArray(worldsResponse) || !Array.isArray(dataCentersResponse)) {
    throw new Error("Universalis 区服数据格式无效");
  }
  const cnDataCenters = dataCentersResponse.filter((entry) => entry?.region === CN_REGION_NAME);
  if (!cnDataCenters.length || cnDataCenters.some((entry) => !entry?.name || !Array.isArray(entry.worlds))) {
    throw new Error("Universalis 国服区服数据不完整");
  }

  state.worlds = worldsResponse
    .filter((entry) => entry && Number.isSafeInteger(Number(entry.id)) && Number(entry.id) > 0)
    .map((entry) => ({ ...entry, id: Number(entry.id) }));
  state.dataCenters = cnDataCenters.map((entry) => ({
    ...entry,
    worlds: entry.worlds
      .map(Number)
      .filter((worldId) => Number.isSafeInteger(worldId) && worldId > 0),
  }));
  state.worldMap = new Map();

  for (const dataCenter of state.dataCenters) {
    for (const worldId of dataCenter.worlds) {
      const sourceWorld = state.worlds.find((world) => world.id === worldId);
      state.worldMap.set(worldId, {
        ...(sourceWorld || { id: worldId, name: `#${worldId}` }),
        region: dataCenter.region,
        dataCenter: dataCenter.name,
        dataCenterName: dataCenter.name,
      });
    }
  }

  syncSalesRankingScopeOptions();
}

export function getMarketScopeOptions() {
  const options = [{ value: "region:中国", label: "中国全区", type: "region" }];
  for (const dataCenter of state.dataCenters) {
    options.push({ value: `dc:${dataCenter.name}`, label: dataCenter.name, type: "dc" });
    for (const worldId of dataCenter.worlds || []) {
      const world = state.worldMap.get(worldId);
      if (world?.name) {
        options.push({
          value: `world:${world.name}`,
          label: `${dataCenter.name} / ${world.name}`,
          type: "world",
          worldId,
        });
      }
    }
  }
  return options;
}

export function syncSalesRankingScopeOptions() {
  if (!dom.salesRankingScope) {
    return;
  }

  const options = getMarketScopeOptions();

  dom.salesRankingScope.innerHTML = options.map((entry) => `
    <option value="${escapeHtml(entry.value)}">${escapeHtml(entry.label)}</option>
  `).join("");

  if (!options.some((entry) => entry.value === state.salesRankingScope)) {
    state.salesRankingScope = options[0].value;
  }
  dom.salesRankingScope.value = state.salesRankingScope;
  if (!state.currentSalesRanking && !dom.salesRankingButton?.disabled) renderSalesRankingIdle();
}

export async function getMarketRows(itemId) {
  if (state.worldRequest) await state.worldRequest;
  const cached = state.caches.market.get(itemId);
  if (cached && Date.now() - cached.loadedAt < MARKET_CACHE_TTL_MS) {
    return cached.promise;
  }

  let failedDataCenters = 0;
  const promise = Promise.all(
    state.dataCenters.map(async (dataCenter) => {
      const fields = "worldUploadTimes,listings.worldID,listings.hq,listings.listingID,listings.pricePerUnit,listings.quantity";
      const url = `${MARKET_API}/${encodeURIComponent(dataCenter.name)}/${itemId}?entries=0&fields=${fields}`;
      try {
        const payload = await fetchJson(url);
        if (!Array.isArray(payload?.listings)) throw new Error("市场数据格式无效");
        return buildWorldRowsFromPayload(dataCenter, payload);
      } catch (error) {
        failedDataCenters += 1;
        console.error(`读取 ${dataCenter.name} 市场数据失败`, error);
        return dataCenter.worlds.map((worldId) => buildEmptyWorldRow(dataCenter, worldId));
      }
    })
  ).then((groups) => {
    if ((failedDataCenters > 0 || !groups.length) && state.caches.market.get(itemId)?.promise === promise) {
      state.caches.market.delete(itemId);
    }
    return groups.flat().sort((left, right) => {
      const leftMissing = left.minPrice == null ? 1 : 0;
      const rightMissing = right.minPrice == null ? 1 : 0;
      if (leftMissing !== rightMissing) {
        return leftMissing - rightMissing;
      }
      if (left.minPrice !== right.minPrice) {
        return (left.minPrice || Number.MAX_SAFE_INTEGER) - (right.minPrice || Number.MAX_SAFE_INTEGER);
      }
      return left.worldName.localeCompare(right.worldName, "zh-CN");
    });
  });

  state.caches.market.set(itemId, { loadedAt: Date.now(), promise });
  return promise;
}

export function buildWorldRowsFromPayload(dataCenter, payload) {
  const listings = Array.isArray(payload.listings) ? payload.listings : [];
  const uploadTimes = payload.worldUploadTimes || {};
  const grouped = new Map();

  for (const listing of listings) {
    const worldId = Number(listing.worldID);
    const qualityKey = listing.hq ? "hq" : "nq";
    const listingId = listing.listingID || `${worldId}-${qualityKey}-${listing.pricePerUnit}-${listing.quantity}`;
    if (!grouped.has(worldId)) {
      grouped.set(worldId, { stats: createEmptyQualityStats() });
    }

    const record = grouped.get(worldId);
    if (record.stats.all.listingIds.has(listingId)) {
      continue;
    }

    accumulateQualityStat(record.stats.all, listing, listingId);
    accumulateQualityStat(record.stats[qualityKey], listing, listingId);
  }

  return dataCenter.worlds.map((worldId) => {
    const world = state.worldMap.get(worldId);
    const record = grouped.get(worldId);
    const qualityStats = record?.stats ? finalizeQualityStats(record.stats) : finalizeQualityStats(createEmptyQualityStats());
    return {
      worldId,
      worldName: world?.name || `#${worldId}`,
      region: world?.region || dataCenter.region,
      marketRegion: dataCenter.name,
      dataCenter: dataCenter.name,
      minPrice: qualityStats.all.minPrice,
      listingCount: qualityStats.all.listingCount,
      unitsForSale: qualityStats.all.unitsForSale,
      qualityStats,
      lastUploadTime: Number(uploadTimes[worldId] || 0) || null,
    };
  });
}

export function buildEmptyWorldRow(dataCenter, worldId) {
  const world = state.worldMap.get(worldId);
  return {
    worldId,
    worldName: world?.name || `#${worldId}`,
    region: world?.region || dataCenter.region,
    marketRegion: dataCenter.name,
    dataCenter: dataCenter.name,
    minPrice: null,
    listingCount: 0,
    unitsForSale: 0,
    qualityStats: finalizeQualityStats(createEmptyQualityStats()),
    lastUploadTime: null,
    fetchFailed: true,
  };
}

export function getRowMarketRegion(row) {
  return row?.marketRegion || row?.dataCenter || row?.region || "未知大区";
}

export function getMarketRegionOptions() {
  return ["全部", ...new Set(state.dataCenters.map((entry) => entry.name).filter(Boolean))];
}

export function getSelectedRegionLabel() {
  return state.selectedRegion === "全部" ? "全大区" : state.selectedRegion;
}

export function filterRowsBySelectedRegion(rows) {
  if (state.selectedRegion === "全部") {
    return rows;
  }
  return rows.filter((row) => getRowMarketRegion(row) === state.selectedRegion);
}

export function summarizeRegions(worldRows) {
  const buckets = new Map();
  for (const row of worldRows) {
    const region = getRowMarketRegion(row);
    if (!buckets.has(region)) {
      buckets.set(region, []);
    }
    buckets.get(region).push(row);
  }

  return Array.from(buckets.entries()).map(([region, rows]) => {
    const priced = rows
      .filter((row) => getSelectedQualityStat(row).minPrice != null)
      .sort((a, b) => getSelectedQualityStat(a).minPrice - getSelectedQualityStat(b).minPrice);
    return {
      region,
      failed: rows.some(row => row.fetchFailed),
      cheapestPrice: getSelectedQualityStat(priced[0] || {}).minPrice ?? null,
    };
  });
}

export function getActiveMarketQuality() {
  return state.selectedMarketQuality || "all";
}

export function setActiveMarketQuality(value) {
  state.selectedMarketQuality = value || "all";
}

export function createEmptyQualityStats() {
  return {
    all: { listingIds: new Set(), minPrice: null, listingCount: 0, unitsForSale: 0 },
    hq: { listingIds: new Set(), minPrice: null, listingCount: 0, unitsForSale: 0 },
    nq: { listingIds: new Set(), minPrice: null, listingCount: 0, unitsForSale: 0 },
  };
}

export function accumulateQualityStat(bucket, listing, listingId) {
  if (bucket.listingIds.has(listingId)) {
    return;
  }

  bucket.listingIds.add(listingId);
  bucket.listingCount += 1;
  bucket.unitsForSale += Number(listing.quantity || 0);
  const price = Number(listing.pricePerUnit);
  if (bucket.minPrice == null || price < bucket.minPrice) {
    bucket.minPrice = price;
  }
}

export function finalizeQualityStats(stats) {
  const toPublic = (bucket) => ({
    minPrice: bucket.minPrice,
    listingCount: bucket.listingCount,
    unitsForSale: bucket.unitsForSale,
  });

  return {
    all: toPublic(stats.all),
    hq: toPublic(stats.hq),
    nq: toPublic(stats.nq),
  };
}

export function getSelectedQualityStat(row) {
  const quality = getActiveMarketQuality();
  return row?.qualityStats?.[quality] || row?.qualityStats?.all || {
    minPrice: null,
    listingCount: 0,
    unitsForSale: 0,
  };
}

export function getQualityOptions(item, worldRows = []) {
  const hasHqListings = worldRows.some((row) => row.qualityStats?.hq?.listingCount > 0);
  return item?.CanBeHq !== false || hasHqListings
    ? [
        { key: "all", label: "全部" },
        { key: "hq", label: "HQ" },
        { key: "nq", label: "非 HQ" },
      ]
    : [{ key: "all", label: "全部" }];
}

export function getMarketModeLabel() {
  const quality = getActiveMarketQuality();
  if (quality === "hq") return "HQ";
  if (quality === "nq") return "非 HQ";
  return "全部";
}

export function renderMarketOverview(item, worldRows) {
  const qualityOptions = getQualityOptions(item, worldRows);
  if (!qualityOptions.some((entry) => entry.key === getActiveMarketQuality())) {
    setActiveMarketQuality("all");
  }

  const scopedRows = filterRowsBySelectedRegion(worldRows);
  const failed = scopedRows.some(row => row.fetchFailed);
  const rowsWithPrice = scopedRows
    .filter((row) => getSelectedQualityStat(row).minPrice != null)
    .sort((left, right) => {
      const leftStat = getSelectedQualityStat(left);
      const rightStat = getSelectedQualityStat(right);
      if (leftStat.minPrice !== rightStat.minPrice) {
        return (leftStat.minPrice || Number.MAX_SAFE_INTEGER) - (rightStat.minPrice || Number.MAX_SAFE_INTEGER);
      }
      return left.worldName.localeCompare(right.worldName, "zh-CN");
    });
  const cheapest = rowsWithPrice[0];
  const regionsCovered = new Set(scopedRows.map((row) => getRowMarketRegion(row))).size;
  const listedWorlds = rowsWithPrice.length;
  const totalListings = rowsWithPrice.reduce((sum, row) => sum + getSelectedQualityStat(row).listingCount, 0);
  const totalUnits = rowsWithPrice.reduce((sum, row) => sum + getSelectedQualityStat(row).unitsForSale, 0);
  const regionSummary = summarizeRegions(worldRows);
  const modeLabel = getMarketModeLabel();
  const regionLabel = getSelectedRegionLabel();

  const marketLoading = state.marketStatus === "loading"
    && state.currentEntity?.type === "item"
    && Number(state.currentEntity.data?.ID) === Number(item?.ID)
    && !worldRows.length;

  const snapshot = state.priceSnapshot;
  const unavailable = failed || (!worldRows.length && state.marketStatus === "error");
  const markup = `
    ${snapshot ? `<div class="notice notice--warn">上次查询 · ${formatTime(snapshot)} · ${state.marketStatus === "error" ? "刷新失败，仅供参考" : "正在刷新报价"}</div>` : ""}
    ${unavailable && !snapshot ? '<div class="notice notice--warn">部分或全部区服读取失败，下方仅统计已取得的价格。请重新查询。</div>' : ""}
    <div class="market-quality-row" role="group" aria-label="商品品质筛选">
      <span>品质：</span>
      ${qualityOptions.map((entry) => `
        <button type="button" class="region-filter${getActiveMarketQuality() === entry.key ? " is-active" : ""}" data-market-quality="${entry.key}" aria-pressed="${getActiveMarketQuality() === entry.key}">${entry.label}</button>
      `).join("")}
    </div>
    <div class="market-overview-grid">
      <div class="metric-card">
        <div class="metric-card__label">${escapeHtml(modeLabel)} ${escapeHtml(regionLabel)}最低价</div>
        <div class="metric-card__value">${marketLoading ? "读取中" : cheapest ? formatPrice(getSelectedQualityStat(cheapest).minPrice) : unavailable ? "读取失败" : "暂无上架"}</div>
        <div class="metric-card__detail">${marketLoading ? "正在从 Universalis 读取各国服大区的市场板数据。" : cheapest ? `${escapeHtml(getRowMarketRegion(cheapest))} / ${escapeHtml(cheapest.worldName)} · ${uploadAge(cheapest.lastUploadTime)}` : unavailable ? "当前没有可靠报价" : `当前大区没有读取到该物品 ${escapeHtml(modeLabel)} 品质的市场板上架。`}</div>
      </div>
      <div class="metric-card">
        <div class="metric-card__label">已覆盖世界服</div>
        <div class="metric-card__value">${listedWorlds} / ${scopedRows.length}</div>
        <div class="metric-card__detail">当前筛选发现价格的世界服 ${listedWorlds} 个，覆盖 ${regionsCovered} 个国服大区。</div>
      </div>
      <div class="metric-card">
        <div class="metric-card__label">${escapeHtml(modeLabel)} 总上架数</div>
        <div class="metric-card__value">${formatNumber(totalListings)}</div>
        <div class="metric-card__detail">汇总当前读取到的市场板记录。</div>
      </div>
      <div class="metric-card">
        <div class="metric-card__label">${escapeHtml(modeLabel)} 总库存量</div>
        <div class="metric-card__value">${formatNumber(totalUnits)}</div>
        <div class="metric-card__detail">按当前读取到的库存数量累计。</div>
      </div>
    </div>
    <div class="market-chip-row">
      ${regionSummary.map((entry) => `
        <div class="market-chip">
          <span>${escapeHtml(entry.region)}</span>
          <strong>${entry.cheapestPrice != null ? formatPrice(entry.cheapestPrice) : entry.failed ? "读取失败" : "暂无"}</strong>
        </div>
      `).join("")}
    </div>
  `;

  dom.marketOverview.innerHTML = wrapCard("市场总览", `${getPreferredItemName(item) || item.Name_en} ${modeLabel} ${regionLabel}价格`, markup);
}

// Store only per-world totals, never player or retainer information.
const snapshotKey = "ff14_market_cn_last_v1";
export function previewPrices(itemId) {
  try {
    const entry = JSON.parse(localStorage.getItem(snapshotKey) || "[]").find(x => x.id === itemId);
    if (entry && Number.isFinite(entry.time) && entry.time <= Date.now() && Date.now() - entry.time < 86400000 &&
        Array.isArray(entry.rows) && entry.rows.length && entry.rows.every(r =>
          typeof r?.worldName === "string" && r.qualityStats?.all && r.qualityStats.hq && r.qualityStats.nq)) {
      return entry;
    }
  } catch { /* Storage is optional. */ }
  return null;
}

export function rememberPrices(id, rows) {
  if (!rows.length || rows.some(r => r.fetchFailed)) return;
  try {
    const time = state.caches.market.get(id)?.loadedAt || Date.now();
    const old = JSON.parse(localStorage.getItem(snapshotKey) || "[]");
    const entries = [{ id, time, rows }, ...old.filter(r => r.id !== id && time - r.time < 86400000)];
    const json = JSON.stringify(entries.slice(0, 40));
    localStorage.setItem(snapshotKey, json);
    if (globalThis.__HOST_BRIDGE__) window.chrome?.webview?.postMessage({ type: "market-snapshots", json });
  } catch { /* A full or unavailable store must not hide a successful quote. */ }
}

export function uploadAge(timestamp, now = Date.now()) {
  if (!timestamp) return "时间未知";
  const minutes = Math.max(0, Math.floor((now - timestamp) / 60000));
  if (minutes < 1) return "刚刚";
  if (minutes < 60) return `${minutes} 分钟前`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} 小时前`;
  return `${Math.floor(minutes / 1440)} 天前 · 可能过期`;
}

export function renderPriceTable() {
  if (!state.currentWorldRows.length) {
    const loading = state.marketStatus === "loading";
    dom.priceTableBody.innerHTML = `<tr><td colspan="7" class="table-empty">${loading ? "正在读取 Universalis 价格数据" : state.marketStatus === "error" ? "市场数据读取失败" : "当前页面没有价格数据"}</td></tr>`;
    return;
  }

  const keyword = dom.worldFilter.value.trim().toLowerCase();
  const rows = state.currentWorldRows
    .filter((row) => {
      const matchesRegion = state.selectedRegion === "全部" || getRowMarketRegion(row) === state.selectedRegion;
      const haystack = `${row.region} ${getRowMarketRegion(row)} ${row.worldName}`.toLowerCase();
      return matchesRegion && (!keyword || haystack.includes(keyword));
    })
    .sort((left, right) => {
      const leftStat = getSelectedQualityStat(left);
      const rightStat = getSelectedQualityStat(right);
      const leftMissing = leftStat.minPrice == null ? 1 : 0;
      const rightMissing = rightStat.minPrice == null ? 1 : 0;
      if (leftMissing !== rightMissing) {
        return leftMissing - rightMissing;
      }
      if (leftStat.minPrice !== rightStat.minPrice) {
        return (leftStat.minPrice || Number.MAX_SAFE_INTEGER) - (rightStat.minPrice || Number.MAX_SAFE_INTEGER);
      }
      return left.worldName.localeCompare(right.worldName, "zh-CN");
    });

  if (!rows.length) {
    dom.priceTableBody.innerHTML = `<tr><td colspan="7" class="table-empty">没有符合当前筛选条件的数据</td></tr>`;
    return;
  }

  const notice = state.priceSnapshot
    ? `<tr><td colspan="7" class="table-empty">上次查询 · ${formatTime(state.priceSnapshot)} · ${state.marketStatus === "error" ? "刷新失败" : "正在刷新"}</td></tr>` : "";
  dom.priceTableBody.innerHTML = notice + rows.map((row) => {
    const stat = getSelectedQualityStat(row);
    if (row.fetchFailed) {
      return `<tr><td>${escapeHtml(getRowMarketRegion(row))}</td><td>${escapeHtml(row.region)}</td>
        <td>${escapeHtml(row.worldName)}</td><td colspan="4">读取失败，请重新查询</td></tr>`;
    }
    return `
      <tr>
        <td>${escapeHtml(getRowMarketRegion(row))}</td>
        <td>${escapeHtml(row.region)}</td>
        <td>${escapeHtml(row.worldName)}</td>
        <td><span class="price-value ${stat.minPrice == null ? "is-missing" : ""}">${stat.minPrice == null ? "暂无上架" : formatPrice(stat.minPrice)}</span></td>
        <td>${formatNumber(stat.listingCount)}</td>
        <td>${formatNumber(stat.unitsForSale)}</td>
        <td title="${formatTime(row.lastUploadTime)}">${uploadAge(row.lastUploadTime)}</td>
      </tr>
    `;
  }).join("");
}

export function renderRegionFilters(regionNames) {
  dom.regionFilters.innerHTML = "";
  const fragment = document.createDocumentFragment();

  for (const region of regionNames) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `region-filter${region === state.selectedRegion ? " is-active" : ""}`;
    button.textContent = region;
    button.addEventListener("click", () => {
      state.selectedRegion = region;
      renderRegionFilters(regionNames);
      if (state.currentEntity?.type === "item") {
        renderMarketOverview(state.currentEntity.data, state.currentWorldRows);
      }
      renderPriceTable();
    });
    fragment.appendChild(button);
  }

  dom.regionFilters.appendChild(fragment);
}

export function getWorldNameById(worldId) {
  const world = state.worldMap.get(Number(worldId));
  return world?.name || (worldId ? `#${worldId}` : "");
}

export function renderSalesRankingIdle() {
  if (!dom.salesRankingStatus || !dom.salesRankingSummary || !dom.salesRankingTableBody) {
    return;
  }
  const scope = getSalesRankingScope();
  dom.salesRankingStatus.innerHTML = `<div class="notice notice--soft">当前范围：${escapeHtml(scope.name)}。点击“加载排行”后再读取销售排行数据。</div>`;
  dom.salesRankingSummary.innerHTML = "";
  dom.salesRankingTableBody.innerHTML = `<tr><td colspan="7" class="table-empty">点击“加载排行”后显示前 ${SALES_RANKING_LIMIT} 名</td></tr>`;
  state.currentSalesRanking = null;
  renderSalesRankingTabs();
}
