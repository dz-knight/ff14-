import { SALES_RANKING_TAX_RATE } from "./state.js";
import { getMarketRows, getMarketScopeOptions, getRowMarketRegion } from "./market.js";
import { getSalesRankingScope } from "./sales-ranking.js";
import { state } from "./state.js";
import { collectRecipeIngredients, escapeHtml, formatNumber, formatPrice } from "./utils.js";
import { renderRouteLink } from "./wiki.js";

export function getCalculationApi() {
  if (window.FF14MarketCalculations) {
    return window.FF14MarketCalculations;
  }
  if (!window.__FF14InlineMarketCalculations) {
    window.__FF14InlineMarketCalculations = createInlineMarketCalculations();
  }
  return window.__FF14InlineMarketCalculations;
}

export function createInlineMarketCalculations() {
  const qualityKeys = ["nq", "hq"];
  const metricValue = (row, metric) => {
    if (metric === "quantity") return row.saleQuantity;
    if (metric === "price") return row.currentPrice;
    return row.salesAmount;
  };
  const hasMetric = (row, metric) => {
    const value = Number(metricValue(row, metric));
    return Number.isFinite(value) && value > 0;
  };
  const sortRowsByMetric = (rows, metric) => [...rows].sort((left, right) => {
    const leftMissing = hasMetric(left, metric) ? 0 : 1;
    const rightMissing = hasMetric(right, metric) ? 0 : 1;
    if (leftMissing !== rightMissing) return leftMissing - rightMissing;
    const diff = Number(metricValue(right, metric) || 0) - Number(metricValue(left, metric) || 0);
    if (diff !== 0) return diff;
    const quantityDiff = Number(right.saleQuantity || 0) - Number(left.saleQuantity || 0);
    if (quantityDiff !== 0) return quantityDiff;
    const priceDiff = Number(right.currentPrice || 0) - Number(left.currentPrice || 0);
    if (priceDiff !== 0) return priceDiff;
    return String(left.itemName).localeCompare(String(right.itemName), "zh-CN");
  });
  const numberOrNull = (value) => {
    const numeric = Number(value);
    return Number.isFinite(numeric) ? numeric : null;
  };
  const positiveOrNull = (value) => {
    const numeric = numberOrNull(value);
    return numeric != null && numeric > 0 ? numeric : null;
  };
  const pickScopeMetric = (bucket, scopeLevel) => {
    const metric = bucket?.[scopeLevel];
    return metric && typeof metric === "object" ? metric : null;
  };
  const maxTimestamp = (values) => {
    const timestamps = values.map(numberOrNull).filter((value) => value != null && value > 0);
    return timestamps.length ? Math.max(...timestamps) : null;
  };
  const resolveItemMeta = (itemLookup, itemId) => {
    if (!itemLookup) return null;
    if (typeof itemLookup === "function") return itemLookup(itemId) || null;
    if (itemLookup instanceof Map) return itemLookup.get(itemId) || null;
    return itemLookup[itemId] || itemLookup[String(itemId)] || null;
  };
  const getMetaName = (meta, itemId) => String(meta?.preferredName || meta?.name || meta?.zhName || meta?.ZhName || meta?.enName || meta?.EnName || `Item #${itemId}`);
  const getMetaIcon = (meta) => String(meta?.icon || meta?.iconUrl || meta?.IconUrl || meta?.iconPath || meta?.IconPath || "");
  const readQualitySummary = (result, qualityKey, scopeLevel) => {
    const quality = result?.[qualityKey] || {};
    const minListing = pickScopeMetric(quality.minListing, scopeLevel);
    const averageSalePrice = pickScopeMetric(quality.averageSalePrice, scopeLevel);
    const dailySaleVelocity = pickScopeMetric(quality.dailySaleVelocity, scopeLevel);
    const recentPurchase = pickScopeMetric(quality.recentPurchase, scopeLevel);
    const currentPrice = positiveOrNull(minListing?.price);
    const saleQuantity = positiveOrNull(dailySaleVelocity?.quantity) || 0;
    const avgSalePrice = positiveOrNull(averageSalePrice?.price);
    const recentPrice = positiveOrNull(recentPurchase?.price);
    return {
      quality: qualityKey,
      currentPrice,
      currentPriceWorldId: numberOrNull(minListing?.worldId),
      saleQuantity,
      averageSalePrice: avgSalePrice,
      salesAmount: avgSalePrice != null ? avgSalePrice * saleQuantity : 0,
      recentPrice,
      recentPurchaseWorldId: numberOrNull(recentPurchase?.worldId),
      recentTimestamp: numberOrNull(recentPurchase?.timestamp),
    };
  };
  const combineAggregatedItem = (result, itemLookup, options = {}) => {
    const itemId = Number(result?.itemId || result?.itemID || 0);
    if (!itemId) return null;
    const scopeLevel = options.scopeLevel || "region";
    const qualities = qualityKeys.map((qualityKey) => readQualitySummary(result, qualityKey, scopeLevel));
    const pricedQuality = qualities.filter((entry) => entry.currentPrice != null).sort((left, right) => left.currentPrice - right.currentPrice)[0] || null;
    const recentQuality = qualities.filter((entry) => entry.recentTimestamp != null).sort((left, right) => right.recentTimestamp - left.recentTimestamp)[0] || null;
    const saleQuantity = qualities.reduce((sum, entry) => sum + entry.saleQuantity, 0);
    const salesAmount = qualities.reduce((sum, entry) => sum + entry.salesAmount, 0);
    const uploadTimes = Array.isArray(result?.worldUploadTimes) ? result.worldUploadTimes : [];
    const priceWorld = pricedQuality?.currentPriceWorldId || options.scopeWorldId;
    const scopedUploadTimes = priceWorld ? uploadTimes.filter(entry => Number(entry.worldId) === Number(priceWorld)) : uploadTimes;
    const meta = resolveItemMeta(itemLookup, itemId);
    const worldId = pricedQuality?.currentPriceWorldId || recentQuality?.recentPurchaseWorldId || options.scopeWorldId || null;
    return {
      itemId,
      itemName: getMetaName(meta, itemId),
      icon: getMetaIcon(meta),
      currentPrice: pricedQuality?.currentPrice ?? null,
      currentPriceWorldId: pricedQuality?.currentPriceWorldId ?? null,
      saleQuantity,
      averageSalePrice: saleQuantity > 0 && salesAmount > 0 ? salesAmount / saleQuantity : null,
      salesAmount,
      recentPrice: recentQuality?.recentPrice ?? null,
      recentPurchaseWorldId: recentQuality?.recentPurchaseWorldId ?? null,
      scopeType: options.scopeType || scopeLevel,
      scopeName: options.scopeName || "",
      worldId,
      worldName: typeof options.worldNameResolver === "function" ? String(options.worldNameResolver(worldId) || "") : "",
      updatedAt: pricedQuality ? maxTimestamp(scopedUploadTimes.map(entry => entry.timestamp)) : recentQuality?.recentTimestamp ?? null,
      qualities,
    };
  };
  const buildSalesRanking = (aggregatedResults, itemLookup, options = {}) => {
    const limit = Math.max(1, Number(options.limit || 30));
    const rows = (Array.isArray(aggregatedResults) ? aggregatedResults : [])
      .map((result) => combineAggregatedItem(result, itemLookup, options))
      .filter(Boolean)
      .filter((row) => hasMetric(row, "revenue") || hasMetric(row, "quantity") || hasMetric(row, "price"));
    const byRevenue = sortRowsByMetric(rows.filter((row) => hasMetric(row, "revenue")), "revenue").slice(0, limit);
    const byQuantity = sortRowsByMetric(rows.filter((row) => hasMetric(row, "quantity")), "quantity").slice(0, limit);
    const byPrice = sortRowsByMetric(rows.filter((row) => hasMetric(row, "price")), "price").slice(0, limit);
    return {
      rows,
      byRevenue,
      byQuantity,
      byPrice,
      topSoldItem: byQuantity[0] || null,
      highestPriceItem: byPrice[0] || null,
      limit,
      scopeName: options.scopeName || "",
      scopeType: options.scopeType || options.scopeLevel || "",
      generatedAt: options.generatedAt || Date.now(),
    };
  };
  const calculateRecipeProfit = (input = {}) => {
    const ingredients = Array.isArray(input.ingredients) ? input.ingredients : [];
    const amountResult = Math.max(1, Number(input.amountResult ?? input.recipe?.AmountResult ?? 1) || 1);
    const taxRateRaw = Number(input.taxRate ?? 0.05);
    const taxRate = Number.isFinite(taxRateRaw) && taxRateRaw >= 0 ? taxRateRaw : 0.05;
    const ingredientLines = ingredients.map((ingredient) => {
      const amount = Math.max(0, Number(ingredient.amount || 0));
      const unitPrice = positiveOrNull(ingredient.unitPrice);
      return {
        ...ingredient,
        amount,
        unitPrice,
        hasPrice: unitPrice != null,
        subtotal: unitPrice != null ? unitPrice * amount : null,
      };
    });
    const missingPriceCount = ingredientLines.filter((entry) => !entry.hasPrice).length;
    const knownCost = ingredientLines.reduce((sum, entry) => sum + (entry.subtotal || 0), 0);
    const totalCost = missingPriceCount ? null : knownCost;
    const resultUnitPrice = positiveOrNull(input.resultUnitPrice);
    const grossRevenue = resultUnitPrice != null ? resultUnitPrice * amountResult : null;
    const estimatedTax = grossRevenue != null ? Math.round(grossRevenue * taxRate) : null;
    const netRevenue = grossRevenue != null ? grossRevenue - estimatedTax : null;
    const netProfit = totalCost != null && netRevenue != null ? netRevenue - totalCost : null;
    return {
      amountResult,
      taxRate,
      ingredientLines,
      missingPriceCount,
      knownCost,
      totalCost,
      resultUnitPrice,
      grossRevenue,
      estimatedTax,
      netRevenue,
      netProfit,
      profitRate: totalCost != null && totalCost > 0 && netProfit != null ? netProfit / totalCost : null,
      canCalculateProfit: missingPriceCount === 0 && resultUnitPrice != null,
    };
  };
  return { buildSalesRanking, calculateRecipeProfit, combineAggregatedItem, sortRowsByMetric };
}

export async function loadRecipeProfit(recipe, selectedScope = null) {
  const recipeId = Number(recipe.ID || 0);
  const panel = document.getElementById(`recipe-profit-${recipeId}`);
  if (!panel) {
    return;
  }

  const ingredients = collectRecipeIngredients(recipe);
  if (!ingredients.length) {
    panel.innerHTML = `<div class="notice notice--soft">当前配方没有可读取的材料数据。</div>`;
    return;
  }

  const scope = selectedScope || getSelectedRecipeProfitScope(recipeId);
  panel.innerHTML = `<div class="loading">正在读取 ${escapeHtml(scope.name)} 材料价格并计算利润</div>`;

  try {
    const staleItems = new Set();
    const pricedIngredients = await Promise.all(ingredients.map(async (ingredient) => ({
      ...ingredient,
      unitPrice: await getLowestMarketPrice(ingredient.itemId, scope, staleItems),
    })));
    const resultItemId = Number(recipe.ItemResultTargetID || recipe.ItemResult?.ID || 0);
    const resultUnitPrice = resultItemId ? await getLowestMarketPrice(resultItemId, scope, staleItems) : null;
    const calc = getCalculationApi();
    const calculation = calc.calculateRecipeProfit({
      recipe,
      amountResult: recipe.AmountResult || 1,
      resultUnitPrice,
      taxRate: SALES_RANKING_TAX_RATE,
      ingredients: pricedIngredients,
    });
    const warning = staleItems.size
      ? `<div class="notice notice--warn">${staleItems.size} 种物品的最低价已超过 24 小时或上传时间未知，交易前请核实。</div>`
      : "";
    panel.innerHTML = warning + renderRecipeProfitResult(recipe, calculation, scope);
  } catch (error) {
    console.error("利润计算失败", error);
    panel.innerHTML = `<div class="notice notice--warn">利润计算失败：${escapeHtml(error?.message || String(error))}</div>`;
  }
}

export function getRecipeProfitScopeOptions() {
  return getMarketScopeOptions();
}

export function getDefaultRecipeProfitScopeValue() {
  if (state.selectedRegion && state.selectedRegion !== "全部") {
    return `dc:${state.selectedRegion}`;
  }
  const rankingScope = getSalesRankingScope();
  if (rankingScope.type === "world" || rankingScope.type === "dc") {
    return rankingScope.value;
  }
  return "region:中国";
}

export function getSelectedRecipeProfitScope(recipeId) {
  const selector = document.querySelector(`[data-profit-scope-recipe-id="${Number(recipeId)}"]`);
  return parseRecipeProfitScope(selector?.value || getDefaultRecipeProfitScopeValue());
}

export function parseRecipeProfitScope(rawValue) {
  const [type, ...nameParts] = String(rawValue || "region:中国").split(":");
  const name = nameParts.join(":") || "中国";
  if (type === "world" && name) {
    const world = state.worlds.find((entry) => entry.name === name);
    return {
      type: "world",
      value: `world:${name}`,
      name,
      apiName: name,
      scopeLevel: "world",
      scopeWorldId: Number(world?.id || 0) || null,
    };
  }
  if (type === "dc" && name) {
    return {
      type: "dc",
      value: `dc:${name}`,
      name,
      apiName: name,
      scopeLevel: "dc",
      scopeWorldId: null,
    };
  }
  return {
    type: "region",
    value: "region:中国",
    name: "中国全区",
    apiName: "中国",
    scopeLevel: "region",
    scopeWorldId: null,
  };
}

export async function getLowestMarketPrice(itemId, scope, staleItems) {
  const itemRows = await getMarketRows(itemId);
  const rows = itemRows.filter((row) => {
    if (scope.type === "world") {
      return row.worldName === scope.name;
    }
    if (scope.type === "dc") {
      return getRowMarketRegion(row) === scope.name;
    }
    return true;
  });
  if (!rows.length || rows.some(row => row.fetchFailed)) {
    throw new Error("区服价格读取不完整，请稍后重试");
  }
  const best = rows.filter(row => row.minPrice != null)
    .sort((a, b) => a.minPrice - b.minPrice || b.lastUploadTime - a.lastUploadTime)[0];
  if (best && (!best.lastUploadTime || Date.now() - best.lastUploadTime >= 86400000)) {
    staleItems?.add(itemId);
  }
  return best?.minPrice ?? null;
}

export function renderRecipeProfitResult(recipe, calculation, scope) {
  const resultName = recipe.ItemResult?.Name || recipe.Name || `配方 #${recipe.ID}`;
  const profitClass = calculation.netProfit == null ? "" : (calculation.netProfit >= 0 ? "is-profit" : "is-loss");
  const materialMarkup = calculation.ingredientLines.map((line) => `
    <div class="profit-material">
      <span class="profit-material__name">${renderRouteLink(line.itemId, line.name, "item") || escapeHtml(line.name)}</span>
      <span class="profit-material__price">${line.hasPrice ? formatPrice(line.unitPrice) : "暂无价格"}</span>
      <span class="profit-material__amount">x${formatNumber(line.amount)}</span>
      <span class="profit-material__subtotal">${line.subtotal == null ? "不计入" : formatPrice(line.subtotal)}</span>
    </div>
  `).join("");
  const missingHint = calculation.missingPriceCount
    ? `<div class="notice notice--warn">有 ${calculation.missingPriceCount} 种材料暂无价格，因此不展示总成本和净利润，避免误导。</div>`
    : "";
  const resultPriceHint = calculation.resultUnitPrice == null
    ? `<div class="notice notice--warn">成品当前没有读取到售价，暂不能计算预计利润。</div>`
    : "";

  return `
    <div class="recipe-profit-result">
      <div class="profit-material-list">
        <div class="profit-material profit-material--head">
          <span>材料</span>
          <span>当前单价</span>
          <span>数量</span>
          <span>小计</span>
        </div>
        ${materialMarkup}
      </div>
      <div class="profit-summary-grid">
        <div class="metric-card">
          <div class="metric-card__label">成本总价</div>
          <div class="metric-card__value">${calculation.totalCost == null ? "无法计算" : formatPrice(calculation.totalCost)}</div>
          <div class="metric-card__detail">范围：${escapeHtml(scope.name)}，按材料当前最低价估算。</div>
        </div>
        <div class="metric-card">
          <div class="metric-card__label">当前售卖最低价</div>
          <div class="metric-card__value">${calculation.resultUnitPrice == null ? "暂无价格" : formatPrice(calculation.resultUnitPrice)}</div>
          <div class="metric-card__detail">${escapeHtml(resultName)} · 产出 ${calculation.amountResult}</div>
        </div>
        <div class="metric-card">
          <div class="metric-card__label">预计税费</div>
          <div class="metric-card__value">${calculation.estimatedTax == null ? "暂无" : formatPrice(calculation.estimatedTax)}</div>
          <div class="metric-card__detail">按市场常见 ${Math.round(calculation.taxRate * 100)}% 税费估算。</div>
        </div>
        <div class="metric-card ${profitClass}">
          <div class="metric-card__label">预计净利润</div>
          <div class="metric-card__value">${calculation.netProfit == null ? "无法计算" : formatPrice(calculation.netProfit)}</div>
          <div class="metric-card__detail">利润率：${calculation.profitRate == null ? "暂无" : `${(calculation.profitRate * 100).toFixed(1)}%`}</div>
        </div>
      </div>
      ${missingHint}
      ${resultPriceHint}
    </div>
  `;
}
