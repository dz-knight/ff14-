import { readAsset, loadDetails } from "./data-cache.js";
import { SEARCH_RESULT_LIMIT, WIKI_RESOLVER_TIMEOUT_MS } from "./state.js";
import { debugLog } from "./debug-log.js";
import { fetchJson } from "./net.js";
import { KNOWN_ITEM_ALIASES_BY_ID, NORMALIZED_KNOWN_ITEM_ALIASES, registerItemAliases, state } from "./state.js";
import { normalizeIconPath, normalizeSearchKey } from "./utils.js";
import { buildWikiSearchUrl, formatWikiSearchQuery } from "./wiki.js";

const validNames = data => Array.isArray(data?.names) && data.names.length > 0
  && data.names.every(row => Number.isSafeInteger(row?.[0]) && row[1]);

function addName(name, alias) {
  const key = normalizeSearchKey(name);
  if (!key) return;
  const matches = state.itemMappingExact.get(key) || [];
  if (!matches.some(entry => entry.itemId === alias.itemId)) matches.push(alias);
  state.itemMappingExact.set(key, matches);
}

function indexNames(data) {
  registerItemAliases(data.aliases);
  state.itemMappingEntries = data.names.map(normalizeMappingEntry);
  state.prefixEntries = null;
  state.itemMappingExact = new Map();
  state.itemMappingById = new Map();
  for (const { itemId, zhName, iconPath } of state.itemMappingEntries) {
    const alias = { itemId, name: zhName, icon: iconPath, fast: true };
    state.itemMappingById.set(itemId, alias);
    addName(zhName, alias);
  }
  state.caches.search.clear();
}

export async function loadItemMapping() {
  if (state.itemMappingEntries?.length) return;
  if (!state.mappingRequest) {
    state.mappingRequest = readAsset("items", validNames).then(indexNames).catch(() => {
      state.itemMappingEntries = [];
      throw new Error("中文物品表下载失败，请检查连接后重新搜索。");
    }).finally(() => { state.mappingRequest = null; });
  }
  return state.mappingRequest;
}

let english;
export async function loadEnglishNames() {
  await loadItemMapping();
  english ??= loadDetails().then(rows => {
    const entries = new Map(state.itemMappingEntries.map(row => [row.itemId, row]));
    for (const [rawId, [name, icon, description]] of Object.entries(rows)) {
      const id = Number(rawId);
      const alias = state.itemMappingById.get(id);
      if (!alias) continue;
      Object.assign(alias, { englishName: name, icon, description });
      const resolved = state.resolvedAliases.get(id);
      if (resolved && !resolved.icon) resolved.icon = icon;
      Object.assign(entries.get(id), { enName: name, enKey: normalizeSearchKey(name), iconPath: icon, zhDescription: description });
      addName(name, alias);
    }
    state.caches.search.clear();
  }).catch(error => { english = null; throw error; });
  return english;
}

export function loadPrefix(key) {
  return readAsset("prefix-" + (key.charCodeAt(0) % 32), validNames);
}

// On cold start, an exact Chinese name can resolve before the all-items index.
export async function prepareSearch(keyword) {
  const key = normalizeSearchKey(keyword);
  if (/[a-z]/.test(key) && !/\p{Script=Han}/u.test(key)) return loadEnglishNames();
  if (state.itemMappingEntries?.length || !key) return;
  const full = loadItemMapping();
  // Give IndexedDB a chance to resolve before starting a second download.
  const ready = await Promise.race([
    full.then(() => true, () => false),
    new Promise(resolve => setTimeout(() => resolve(false), 100)),
  ]);
  if (ready) return;
  const prefix = loadPrefix(key).then(data => {
    if (state.itemMappingEntries?.length) return;
    registerItemAliases(data.aliases);
    const matches = data.names.filter(row => normalizeSearchKey(row[1]).startsWith(key));
    if (!matches.length && !NORMALIZED_KNOWN_ITEM_ALIASES[key]) return full;
    state.itemMappingExact ??= new Map();
    state.prefixEntries ??= new Map();
    for (const row of matches) {
      const { itemId, zhName: name, iconPath } = normalizeMappingEntry(row);
      const alias = { itemId, name, icon: iconPath, fast: true };
      state.itemMappingById.set(itemId, alias);
      addName(name, alias);
    }
    state.prefixEntries.set(key, matches.map(normalizeMappingEntry));
  });
  await Promise.any([full, prefix]).catch(() => full);
}

export function normalizeMappingEntry(entry) {
  if (Array.isArray(entry)) {
    const [itemId, zhName, third, path] = entry;
    const compact = typeof third === "number";
    const enName = compact ? "" : third;
    const iconId = compact ? String(third).padStart(6, "0") : "";
    const iconPath = compact ? `${iconId.slice(0, 3)}000/${iconId}.png` : path;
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
  const entries = state.itemMappingEntries?.length ? state.itemMappingEntries : state.prefixEntries?.get(normalized);
  if (!normalized || !entries?.length) {
    return [];
  }

  const rankedRows = window.FF14SearchRanking?.rankLocalItems
    ? window.FF14SearchRanking.rankLocalItems(entries, keyword, SEARCH_RESULT_LIMIT)
    : entries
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
    preferredEnglishName: resolved.englishName || "",
    preferredDescription: resolved.description || "物品资料正在加载",
    icon: resolved.icon || "",
    fast: !!resolved.fast,
  });
  state.caches.item.delete(itemId);

  return [
    {
      ID: itemId,
      Name: resolved.name || keyword,
      Name_en: resolved.englishName || "",
      Name_ja: "",
      Icon: resolved.icon || "",
      LevelItem: 0,
      ItemUICategory: { Name: "国服物品" },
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
  if (aliasMeta?.fast) {
    // Local mapping is authoritative for a fast alias. Do not let CafeMaker or XIVAPI
    // delay the independent Universalis market request.
    return applyAliasMetaToItem(null, aliasMeta, itemId);
  }

  const fallback = await fetchXivApiItem(itemId).catch(() => null);
  if (!fallback && !aliasMeta) throw new Error(`物品 #${itemId} 的百科数据暂不可用`);
  return applyAliasMetaToItem(fallback, aliasMeta, itemId);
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
    ItemUICategory: { Name: "国服物品" },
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
      : { Name: "国服物品" },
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

export async function searchItems(keyword) {
  const alias = resolveKnownItemAlias(keyword);
  if (alias) return buildResolvedAliasItems(keyword, alias);
  return searchItemsFromMapping(keyword);
}
