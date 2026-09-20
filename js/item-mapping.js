import { ENCYCLOPEDIA_API, SEARCH_RESULT_LIMIT, SEARCH_REMOTE_TIMEOUT_MS, WIKI_RESOLVER_TIMEOUT_MS } from "./state.js";
import { debugLog } from "./debug-log.js";
import { fetchJson } from "./net.js";
import { KNOWN_ITEM_ALIASES_BY_ID, NORMALIZED_KNOWN_ITEM_ALIASES, registerItemAliases, state } from "./state.js";
import { normalizeIconPath, normalizeSearchKey } from "./utils.js";
import { buildWikiSearchUrl, formatWikiSearchQuery } from "./wiki.js";

export const ITEM_MAPPING_URL = "./data/item_mapping.min.json?v=20260609-v1";
export const ITEM_ALIASES_URL = "./data/item_aliases.json?v=20260918-v1";

// Load the extra CN-name aliases from data/item_aliases.json and register them
// into the runtime alias indexes, so a naming discrepancy is fixed by editing
// data rather than shipping a new build.
async function loadItemAliases() {
  try {
    const payload = await fetchJson(ITEM_ALIASES_URL);
    const aliases = payload?.aliases && typeof payload.aliases === "object" ? payload.aliases : {};
    registerItemAliases(aliases);
    debugLog(`[aliases] loaded count=${Object.keys(aliases).length}`);
  } catch (error) {
    // The alias file is optional — the app still works without it.
    debugLog(`[aliases] load-failed error=${error?.message || error}`);
  }
}

export async function loadItemMapping() {
  await loadItemAliases();
  try {
    const payload = await fetchJson(ITEM_MAPPING_URL);
    const entries = Array.isArray(payload?.entries) ? payload.entries : (Array.isArray(payload?.Entries) ? payload.Entries : []);
    state.itemMappingEntries = entries
      .map(normalizeMappingEntry)
      .filter((entry) => entry
        && Number.isSafeInteger(entry.itemId)
        && entry.itemId > 0
        && (entry.zhName || entry.enName));
    state.itemMappingExact = new Map();
    state.itemMappingById = new Map();

    for (const entry of state.itemMappingEntries) {
      const { itemId, zhName, enName, zhDescription, iconPath } = entry;
      const alias = {
        itemId: Number(itemId),
        name: String(zhName || ""),
        englishName: String(enName || ""),
        icon: normalizeIconPath(iconPath),
        iconPath: String(iconPath || ""),
        fast: true,
        description: String(zhDescription || "该结果通过本地客户端双语映射表解析得到。"),
      };
      state.itemMappingById.set(alias.itemId, alias);

      for (const key of [alias.name, alias.englishName]) {
        const normalized = normalizeSearchKey(key);
        if (!normalized) continue;
        if (!state.itemMappingExact.has(normalized)) {
          state.itemMappingExact.set(normalized, []);
        }
        state.itemMappingExact.get(normalized).push(alias);
      }
    }

    debugLog(`[mapping] loaded entries=${state.itemMappingEntries.length}`);
  } catch (error) {
    state.itemMappingEntries = [];
    state.itemMappingExact = new Map();
    state.itemMappingById = new Map();
    debugLog(`[mapping] load-failed error=${error?.message || error}`);
  }
}

export function normalizeMappingEntry(entry) {
  if (Array.isArray(entry)) {
    const [itemId, zhName, enName, iconPath] = entry;
    return {
      itemId: Number(itemId),
      zhName: String(zhName || ""),
      enName: String(enName || ""),
      zhKey: normalizeSearchKey(zhName),
      enKey: normalizeSearchKey(enName),
      iconPath: String(iconPath || ""),
    };
  }

  if (entry && typeof entry === "object") {
    const zhName = String(entry.ZhName ?? entry.zhName ?? "");
    const enName = String(entry.EnName ?? entry.enName ?? "");
    return {
      itemId: Number(entry.ItemId ?? entry.itemId ?? 0),
      zhName,
      enName,
      zhKey: normalizeSearchKey(zhName),
      enKey: normalizeSearchKey(enName),
      zhDescription: String(entry.ZhDescription ?? entry.zhDescription ?? ""),
      iconPath: String(entry.IconPath ?? entry.iconPath ?? ""),
    };
  }

  return null;
}

export function resolveKnownItemAlias(keyword) {
  const text = normalizeSearchKey(keyword);
  const matches = NORMALIZED_KNOWN_ITEM_ALIASES[text] || state.resolvedQueries.get(text) || state.itemMappingExact?.get(text) || null;
  if (Array.isArray(matches)) {
    return matches.length === 1 ? matches[0] : null;
  }
  return matches;
}

export function rememberResolvedAlias(keyword, resolved) {
  const itemId = Number(resolved?.itemId);
  if (!Number.isSafeInteger(itemId) || itemId <= 0) {
    return;
  }

  const normalizedKeyword = normalizeSearchKey(keyword);
  const alias = {
    itemId,
    name: String(resolved.name || keyword || ""),
    englishName: String(resolved.englishName || ""),
    icon: String(resolved.icon || ""),
    fast: true,
    description: String(resolved.description || ""),
  };

  if (normalizedKeyword) {
    state.resolvedQueries.set(normalizedKeyword, alias);
  }

  state.resolvedAliases.set(alias.itemId, {
    preferredName: alias.name,
    preferredEnglishName: alias.englishName,
    preferredDescription: alias.description,
    icon: alias.icon,
    fast: true,
  });
}

export function searchItemsFromMapping(keyword) {
  const normalized = normalizeSearchKey(keyword);
  if (!normalized || !Array.isArray(state.itemMappingEntries) || !state.itemMappingEntries.length) {
    return [];
  }

  const rankedRows = window.FF14SearchRanking?.rankLocalItems
    ? window.FF14SearchRanking.rankLocalItems(state.itemMappingEntries, keyword, SEARCH_RESULT_LIMIT)
    : state.itemMappingEntries
      .filter((row) => normalizeSearchKey(row.zhName).includes(normalized) || normalizeSearchKey(row.enName).includes(normalized))
      .slice(0, SEARCH_RESULT_LIMIT);

  return rankedRows.map((row) => {
    const { itemId, zhName, enName, zhDescription, iconPath } = row;
    const mappingAlias = {
      itemId: Number(itemId),
      name: String(zhName || ""),
      englishName: String(enName || ""),
      description: String(zhDescription || ""),
      icon: normalizeIconPath(iconPath),
      iconPath: String(iconPath || ""),
      fast: true,
    };
    return {
      ID: Number(itemId),
      Name: String(zhName || ""),
      Name_en: String(enName || ""),
      Name_ja: "",
      Description: String(zhDescription || ""),
      Icon: mappingAlias.icon,
      LevelItem: 0,
      ItemUICategory: { Name: "双语映射" },
      __mappingAlias: mappingAlias,
    };
  });
}

export function buildResolvedAliasItems(keyword, resolved) {
  const itemId = Number(resolved?.itemId);
  if (!Number.isSafeInteger(itemId) || itemId <= 0) {
    return [];
  }
  const normalizedKeyword = normalizeSearchKey(keyword);
  state.resolvedQueries.set(normalizedKeyword, {
    itemId,
    name: resolved.name || keyword,
    englishName: resolved.englishName || keyword,
    icon: resolved.icon || "",
    fast: true,
    description: resolved.description || "",
  });
  state.resolvedAliases.set(itemId, {
    preferredName: resolved.name || keyword,
    preferredEnglishName: resolved.englishName || keyword,
    preferredDescription: resolved.description || "该物品通过中文别名映射或 Wiki/英文站兜底解析得到，当前价格可用，但百科详情可能不完整。",
    icon: resolved.icon || "",
    fast: !!resolved.fast,
  });
  state.caches.item.delete(itemId);

  return [
    {
      ID: itemId,
      Name: resolved.name || keyword,
      Name_en: resolved.englishName || keyword,
      Name_ja: "",
      Icon: resolved.icon || "",
      LevelItem: 0,
      ItemUICategory: { Name: "别名/Wiki -> Universalis 英文站兜底解析" },
    }
  ];
}

export function getItemAliasMeta(itemId) {
  const numericId = Number(itemId);
  return state.resolvedAliases.get(numericId)
    || KNOWN_ITEM_ALIASES_BY_ID.get(numericId)
    || state.itemMappingById?.get(numericId)
    || null;
}

export function getAliasDisplayName(aliasMeta) {
  return String(aliasMeta?.preferredName || aliasMeta?.name || "").trim();
}

export function getAliasEnglishName(aliasMeta) {
  return String(aliasMeta?.preferredEnglishName || aliasMeta?.englishName || "").trim();
}

export function getAliasDescription(aliasMeta) {
  return String(aliasMeta?.preferredDescription || aliasMeta?.description || "").trim();
}

export function getPreferredItemName(item) {
  const itemId = item?.ID ? Number(item.ID) : 0;
  const aliasMeta = itemId
    ? getItemAliasMeta(itemId)
    : null;
  return getAliasDisplayName(aliasMeta) || item?.Name || item?.Name_en || "";
}

export function getPreferredItemNameById(itemId, fallbackName = "") {
  const numericId = Number(itemId);
  const aliasMeta = getItemAliasMeta(numericId);
  const preferredName = getAliasDisplayName(aliasMeta);
  if (preferredName) {
    return preferredName;
  }
  return String(fallbackName || "");
}

export async function getItem(itemId) {
  itemId = Number(itemId);
  if (!Number.isSafeInteger(itemId) || itemId <= 0) {
    throw new Error("物品 ID 无效");
  }
  if (!state.caches.item.has(itemId)) {
    const promise = fetchItemWithFallback(itemId).catch((error) => {
      if (state.caches.item.get(itemId) === promise) {
        state.caches.item.delete(itemId);
      }
      throw error;
    });
    state.caches.item.set(itemId, promise);
  }
  return state.caches.item.get(itemId);
}

export async function fetchItemWithFallback(itemId) {
  const aliasMeta = getItemAliasMeta(itemId);
  const columns = encodeURIComponent([
    "ID",
    "Name",
    "Name_en",
    "Name_ja",
    "Description",
    "Icon",
    "ItemUICategory.Name",
    "LevelItem",
    "PriceLow",
    "PriceMid",
    "CanBeHq",
    "IsUntradable",
    "GamePatch.Name",
    "Patch",
    "GameContentLinks",
  ].join(","));
  const url = `${ENCYCLOPEDIA_API}/item/${itemId}?language=chs&columns=${columns}`;
  if (aliasMeta?.fast) {
    // Local mapping is authoritative for a fast alias. Do not let CafeMaker or XIVAPI
    // delay the independent Universalis market request.
    return applyAliasMetaToItem(null, aliasMeta, itemId);
  }

  const primary = await fetchJson(url).catch(() => null);
  if (!needsXivApiSupplement(primary, aliasMeta)) {
    return applyAliasMetaToItem(primary, aliasMeta, itemId);
  }

  const xivapi = await fetchXivApiItem(itemId).catch(() => null);
  const primaryHasIdentity = Boolean(primary && (primary.Name || primary.Name_en));
  if (!primaryHasIdentity && !xivapi && !aliasMeta) {
    throw new Error(`物品 #${itemId} 的百科数据暂不可用`);
  }
  return applyAliasMetaToItem(mergeItemPayload(primary, xivapi, itemId), aliasMeta, itemId);
}

export function needsXivApiSupplement(item, aliasMeta) {
  if (!item) {
    return true;
  }
  if (!item.Name && !item.Name_en) {
    return true;
  }
  if (!item.Icon) {
    return true;
  }
  return false;
}

export async function fetchXivApiItem(itemId) {
  const url = `https://v2.xivapi.com/api/sheet/Item/${itemId}?fields=Name,Description,Icon,ItemUICategory.Name,LevelItem,CanBeHq,IsUntradable,Patch`;
  const payload = await fetchJson(url);
  const fields = payload?.fields;
  if (!fields || typeof fields !== "object" || !String(fields.Name || "").trim()) {
    throw new Error(`XIVAPI 未返回物品 #${itemId} 的有效数据`);
  }
  return {
    ID: itemId,
    Name: fields.Name || "",
    Name_en: fields.Name || "",
    Name_ja: "",
    Description: fields.Description || "",
    Icon: normalizeIconPath(fields.Icon?.path),
    ItemUICategory: {
      Name: fields.ItemUICategory?.fields?.Name || "未分类",
    },
    LevelItem: fields.LevelItem?.row_id || fields.LevelItem || 0,
    PriceLow: 0,
    PriceMid: 0,
    CanBeHq: typeof fields.CanBeHq === "boolean" ? fields.CanBeHq : null,
    IsUntradable: !!fields.IsUntradable,
    GamePatch: {
      Name: fields.Patch ? `Patch ${fields.Patch}` : "未知版本",
    },
    Patch: fields.Patch || 0,
    GameContentLinks: {},
  };
}

export function mergeItemPayload(primary, fallback, itemId) {
  const source = primary || {};
  const backup = fallback || {};
  return {
    ID: itemId,
    Name: source.Name || backup.Name || "",
    Name_en: source.Name_en || backup.Name_en || backup.Name || "",
    Name_ja: source.Name_ja || backup.Name_ja || "",
    Description: source.Description || backup.Description || "",
    Icon: source.Icon || backup.Icon || "",
    ItemUICategory: source.ItemUICategory?.Name
      ? source.ItemUICategory
      : (backup.ItemUICategory || { Name: "未分类" }),
    LevelItem: source.LevelItem || backup.LevelItem || 0,
    PriceLow: source.PriceLow || backup.PriceLow || 0,
    PriceMid: source.PriceMid || backup.PriceMid || 0,
    CanBeHq: source.CanBeHq ?? backup.CanBeHq ?? null,
    IsUntradable: source.IsUntradable ?? backup.IsUntradable ?? false,
    GamePatch: source.GamePatch?.Name ? source.GamePatch : (backup.GamePatch || { Name: "未知版本" }),
    Patch: source.Patch || backup.Patch || 0,
    GameContentLinks: source.GameContentLinks || backup.GameContentLinks || {},
  };
}

export function applyAliasMetaToItem(item, aliasMeta, itemId) {
  const base = item || {
    ID: itemId,
    Name: "",
    Name_en: "",
    Name_ja: "",
    Description: "",
    Icon: "",
    ItemUICategory: { Name: "别名/Wiki/Universalis 兜底解析" },
    LevelItem: 0,
    PriceLow: 0,
    PriceMid: 0,
    CanBeHq: null,
    IsUntradable: false,
    GamePatch: { Name: "未知版本" },
    Patch: 0,
    GameContentLinks: {},
  };
  if (!aliasMeta) {
    return base;
  }

  const aliasName = getAliasDisplayName(aliasMeta);
  const aliasEnglishName = getAliasEnglishName(aliasMeta);
  const aliasDescription = getAliasDescription(aliasMeta);

  return {
    ...base,
    Name: aliasName || base.Name || base.Name_en || `物品 #${itemId}`,
    Name_en: base.Name_en || aliasEnglishName || base.Name || "",
    Description: aliasDescription || base.Description || "",
    Icon: base.Icon || aliasMeta.icon || "",
    ItemUICategory: base.ItemUICategory?.Name
      ? base.ItemUICategory
      : { Name: "别名/Wiki/Universalis 兜底解析" },
  };
}

export function resolveItemViaWikiFallback(keyword) {
  const query = formatWikiSearchQuery(keyword);
  if (!query || !window.__HOST_BRIDGE__) {
    return Promise.resolve(null);
  }

  debugLog(`[wikiFallback:http-begin] keyword=${keyword}`);
  return fetchJson(`/__resolve_item`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json; charset=utf-8",
      },
      body: JSON.stringify({ Query: query }),
      timeoutMs: WIKI_RESOLVER_TIMEOUT_MS,
    })
    .then((data) => {
      debugLog(`[wikiFallback:http-result] keyword=${keyword} success=${!!data?.success} itemId=${data?.itemId ?? ""} english=${data?.englishName ?? ""}`);
      return (data && (data.success || data.itemId || data.title || data.url || data.englishName)) ? data : null;
    })
    .catch((error) => {
      debugLog(`[wikiFallback:http-error] keyword=${keyword} error=${error?.message || error}`);
      return null;
    });
}

export async function tryResolveAmbiguousViaWiki(keyword) {
  const wikiResolved = await resolveItemViaWikiFallback(keyword);
  if (!wikiResolved) {
    return null;
  }

  if (wikiResolved.itemId) {
    const entry = buildResolvedAliasItems(keyword, {
      itemId: wikiResolved.itemId,
      name: wikiResolved.title || keyword,
      englishName: wikiResolved.englishName || wikiResolved.title || keyword,
      icon: "",
      fast: true,
      description: "该结果通过国服 Wiki 二次兜底解析得到。",
    })[0];
    if (!entry) {
      return null;
    }

    return {
      type: "item",
      id: entry.ID,
      name: entry.Name || entry.Name_en || `物品 #${entry.ID}`,
      subtitle: `${entry.ItemUICategory?.Name || "未分类"} · 物品等级 ${entry.LevelItem || 0} · ${entry.Name_en || "无英文名"}`,
      icon: entry.Icon,
      raw: entry,
    };
  }

  if (wikiResolved.title || wikiResolved.url) {
    return {
      type: "wiki",
      id: 0,
      name: wikiResolved.title || keyword,
      subtitle: "国服 Wiki 命中结果，当前无法直接映射为可定价物品，可先打开 Wiki 继续确认",
      icon: "",
      raw: {
        wikiUrl: wikiResolved.url || buildWikiSearchUrl(keyword),
      },
    };
  }

  return null;
}

export async function searchItemsFromRemote(keyword, { allowDeepFallback = true } = {}) {
  const exactAlias = resolveKnownItemAlias(keyword);
  if (exactAlias) {
    debugLog(`[searchItems:known-alias] keyword=${keyword} itemId=${exactAlias.itemId} english=${exactAlias.englishName}`);
    return buildResolvedAliasItems(keyword, exactAlias);
  }

  debugLog(`[searchItems:start] keyword=${keyword}`);
  const encoded = encodeURIComponent(keyword);
  const columns = encodeURIComponent("ID,Name,Name_en,Name_ja,Icon,LevelItem,ItemUICategory.Name");
  const primaryUrl = `${ENCYCLOPEDIA_API}/search?indexes=Item&string=${encoded}&language=chs&limit=50&columns=${columns}`;
  let remoteError = null;
  const primary = await fetchJson(primaryUrl, { timeoutMs: SEARCH_REMOTE_TIMEOUT_MS }).catch((error) => {
    remoteError = error;
    debugLog(`[searchItems:primary-failed] keyword=${keyword} error=${error?.message || error}`);
    return null;
  });
  if (primary && !Array.isArray(primary.Results)) {
    remoteError = new Error("物品数据源返回格式无效");
  }
  const results = Array.isArray(primary?.Results) ? primary.Results.slice(0, SEARCH_RESULT_LIMIT) : [];
  debugLog(`[searchItems:primary] keyword=${keyword} count=${results.length}`);

  if (results.length > 0) {
    return results;
  }

  const fallbackUrl = `${ENCYCLOPEDIA_API}/search?indexes=Item&string=${encoded}&language=en&limit=50&columns=${columns}`;
  const fallback = await fetchJson(fallbackUrl, { timeoutMs: SEARCH_REMOTE_TIMEOUT_MS }).catch((error) => {
    remoteError = remoteError || error;
    debugLog(`[searchItems:fallback-failed] keyword=${keyword} error=${error?.message || error}`);
    return null;
  });
  if (fallback && !Array.isArray(fallback.Results)) {
    remoteError = remoteError || new Error("物品数据源返回格式无效");
  }
  const fallbackResults = Array.isArray(fallback?.Results) ? fallback.Results.slice(0, SEARCH_RESULT_LIMIT) : [];
  debugLog(`[searchItems:fallback-en] keyword=${keyword} count=${fallbackResults.length}`);
  if (fallbackResults.length > 0) {
    return fallbackResults;
  }

  if (!allowDeepFallback) {
    debugLog(`[searchItems:skip-deep-fallback] keyword=${keyword}`);
    if (remoteError) {
      throw new Error(`物品数据源不可用：${remoteError?.message || remoteError}`);
    }
    return [];
  }

  const wikiResolved = await resolveItemViaWikiFallback(keyword);
  debugLog(`[searchItems:wiki-fallback-result] keyword=${keyword} success=${!!wikiResolved} itemId=${wikiResolved?.itemId ?? ""} english=${wikiResolved?.englishName ?? ""}`);
  if (wikiResolved?.itemId) {
    return buildResolvedAliasItems(keyword, {
      itemId: wikiResolved.itemId,
      englishName: wikiResolved.englishName || wikiResolved.title || keyword,
      description: "该物品通过国服 Wiki -> Universalis 英文站兜底解析得到，当前价格可用，但百科详情可能不完整。",
    });
  }

  if (remoteError) {
    throw new Error(`物品数据源不可用：${remoteError?.message || remoteError}`);
  }

  return [];
}

export async function searchItems(keyword, { allowDeepFallback = true } = {}) {
  const mapped = searchItemsFromMapping(keyword);
  if (mapped.length) {
    debugLog(`[searchItems:mapping-fuzzy] keyword=${keyword} count=${mapped.length}`);
    return mapped;
  }

  return searchItemsFromRemote(keyword, { allowDeepFallback });
}
