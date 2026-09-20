import { ENCYCLOPEDIA_API } from "./state.js";
import { debugLog } from "./debug-log.js";
import { getPreferredItemName } from "./item-mapping.js";
import { fetchJson } from "./net.js";
import { FETCH_LIMITS, state } from "./state.js";
import { flattenLinkValues, flattenRawLinkValues, formatNpcCoordinate, formatPrice, formatShopLocation, mapLevelLocation, pickGarlandNpcSearchResult, uniqueNumbers } from "./utils.js";

export function collectShopSources(item, resolvedGilShopSources = []) {
  const links = item.GameContentLinks || {};
  const entries = [];
  const gilShopIds = getGilShopIds(item);
  const gilShopCount = gilShopIds.length;
  const specialShopCount = flattenLinkValues(links.SpecialShop).length;
  const companyCount = flattenLinkValues(links.CompanyCraftSupplyItem).length;
  const itemName = getPreferredItemName(item) || item.Name || item.Name_en || "";

  if (resolvedGilShopSources.length > 0) {
    for (const source of resolvedGilShopSources) {
      const location = formatShopLocation(source);
      if (!source.npcName || !source.coordinate || !location) {
        continue;
      }
      const vendorText = [source.npcName, source.npcTitle].filter(Boolean).join(" / ");
      entries.push({
        title: `${vendorText}`,
        description: `NPC 商店售价 ${formatPrice(source.price)}。位置：${location}。`,
        lines: [
          { label: "售价", value: formatPrice(source.price) },
          { label: "位置", value: location },
          { label: "商店记录", value: `#${source.shopId}` },
        ],
        query: source.wikiQuery || `${itemName} ${source.npcName || ""} 商店`,
      });
    }
  } else if (gilShopCount > 0) {
    entries.push({
      title: "普通商店来源",
      description: `检测到 ${gilShopCount} 条普通商店关联记录。该物品可通过 NPC 商店购买，售价通常为 ${formatPrice(getNpcShopPrice(item))}。`,
      lines: [
        { label: "来源类型", value: "普通商店" },
        { label: "NPC 售价", value: formatPrice(getNpcShopPrice(item)) },
        { label: "关联记录", value: `${gilShopCount} 条` },
      ],
      query: `${itemName} 商店 NPC`,
    });
  }

  if (specialShopCount > 0) {
    entries.push({
      title: "特殊商店来源",
      description: `检测到 ${specialShopCount} 条特殊商店关联记录。该物品可能通过代币、票据或兑换型商店获取。`,
      lines: [
        { label: "来源类型", value: "特殊商店 / 兑换商店" },
        { label: "关联记录", value: `${specialShopCount} 条` },
      ],
      query: `${itemName} 特殊商店`,
    });
  }

  if (companyCount > 0) {
    entries.push({
      title: "工房 / 部队来源",
      description: `检测到 ${companyCount} 条部队工房关联记录。该物品可能与部队工房或相关 NPC 交互有关。`,
      lines: [
        { label: "来源类型", value: "部队工房 / 工房供应" },
        { label: "关联记录", value: `${companyCount} 条` },
      ],
      query: `${itemName} 部队工房`,
    });
  }

  return entries;
}

export function getGilShopIds(item) {
  return uniqueNumbers(flattenRawLinkValues(item?.GameContentLinks?.GilShopItem)
    .map((value) => Math.trunc(Number(value)))
    .filter((value) => Number.isFinite(value) && value > 0));
}

export function getNpcShopPrice(item) {
  const price = Number(item?.PriceMid || 0);
  return Number.isFinite(price) && price > 0 ? price : null;
}

export async function getShopSources(item, shopIds) {
  const ids = uniqueNumbers(shopIds).slice(0, FETCH_LIMITS.shopSources);
  if (!ids.length) {
    return [];
  }

  const groups = await Promise.all(ids.map((shopId) => getShopSource(item, shopId)));
  return groups.flat().filter(Boolean);
}

export async function getShopSource(item, shopId) {
  if (!shopId) {
    return [];
  }

  const cacheKey = `${item?.ID || 0}:${shopId}`;
  if (state.caches.shopSource.has(cacheKey)) {
    return state.caches.shopSource.get(cacheKey);
  }

  const promise = resolveShopSource(item, shopId).catch((error) => {
    if (state.caches.shopSource.get(cacheKey) === promise) state.caches.shopSource.delete(cacheKey);
    throw error;
  });
  state.caches.shopSource.set(cacheKey, promise);
  return promise;
}

export async function resolveShopSource(item, shopId) {
  const npcs = await findShopNpcs(shopId);
  const price = getNpcShopPrice(item);
  const itemName = getPreferredItemName(item) || item?.Name || item?.Name_en || "";

  if (!npcs.length) {
    debugLog(`[shopSource:unresolved] shopId=${shopId} item=${itemName}`);
    return [];
  }

  const details = await Promise.all(
    npcs.slice(0, FETCH_LIMITS.shopNpcsPerShop).map((npc) => getNpcShopDetail(npc.id || npc.rowId, shopId, itemName, price))
  );
  const validDetails = details.filter((detail) => detail?.coordinate);
  if (!validDetails.length) {
    debugLog(`[shopSource:no-coordinate] shopId=${shopId} item=${itemName}`);
  }
  return validDetails;
}

export async function findShopNpcs(shopId) {
  if (state.caches.shopNpc.has(shopId)) {
    return state.caches.shopNpc.get(shopId);
  }

  const query = encodeURIComponent(`+ENpcData[]=${shopId}`);
  const fields = encodeURIComponent("ENpcData");
  const url = `https://v2.xivapi.com/api/search?sheets=ENpcBase&fields=${fields}&limit=${FETCH_LIMITS.shopNpcsPerShop}&query=${query}`;
  const promise = fetchJson(url)
    .then((payload) => (payload.results || []).map((entry) => ({
      id: Number(entry.row_id || 0),
      rowId: Number(entry.row_id || 0),
    })).filter((entry) => entry.id > 0))
    .catch((error) => {
      if (state.caches.shopNpc.get(shopId) === promise) state.caches.shopNpc.delete(shopId);
      debugLog(`[shopNpc:failed] shopId=${shopId} error=${error?.message || error}`);
      return [];
    });

  state.caches.shopNpc.set(shopId, promise);
  return promise;
}

export async function getNpcShopDetail(npcId, shopId, itemName, price) {
  if (!npcId) {
    return null;
  }

  const npc = await getNpcResident(npcId);
  if (!npc?.name && !npc?.nameEn) {
    return null;
  }
  const [map, location] = await Promise.all([
    npc?.mapId ? getMapInfo(npc.mapId) : null,
    getNpcLocation(npcId, npc).catch((error) => {
      debugLog(`[npcLocation:failed] npcId=${npcId} error=${error?.message || error}`);
      return null;
    }),
  ]);
  const locationMap = location?.mapId && location.mapId !== map?.id
    ? await getMapInfo(location.mapId)
    : null;
  const displayMap = locationMap || map;
  return {
    shopId,
    npcId,
    npcName: npc?.name || npc?.nameEn || `NPC #${npcId}`,
    npcTitle: npc?.title || "",
    price,
    mapName: displayMap?.name || map?.name || "",
    regionName: displayMap?.region || map?.region || "",
    placeName: displayMap?.place || map?.place || "",
    coordinate: location?.coordinate || "",
    wikiQuery: `${itemName} ${npc?.name || npc?.nameEn || ""}`,
  };
}

export async function getNpcResident(npcId) {
  if (state.caches.npc.has(npcId)) {
    return state.caches.npc.get(npcId);
  }

  const columns = encodeURIComponent("ID,Name,Name_en,Title,Title_en,Map");
  const url = `${ENCYCLOPEDIA_API}/ENpcResident/${npcId}?language=chs&columns=${columns}`;
  const promise = fetchJson(url)
    .then((payload) => ({
      id: Number(payload.ID || npcId),
      name: payload.Name || payload.Name_chs || "",
      nameEn: payload.Name_en || "",
      title: payload.Title || payload.Title_chs || "",
      titleEn: payload.Title_en || "",
      mapId: Number(payload.Map || 0) || null,
    }))
    .catch((error) => {
      if (state.caches.npc.get(npcId) === promise) state.caches.npc.delete(npcId);
      debugLog(`[npc:failed] npcId=${npcId} error=${error?.message || error}`);
      return null;
    });

  state.caches.npc.set(npcId, promise);
  return promise;
}

export async function getMapInfo(mapId) {
  if (state.caches.map.has(mapId)) {
    return state.caches.map.get(mapId);
  }

  const columns = encodeURIComponent("ID,PlaceName.Name,PlaceNameRegion.Name,PlaceNameSub.Name,SizeFactor,OffsetX,OffsetY");
  const url = `${ENCYCLOPEDIA_API}/map/${mapId}?language=chs&columns=${columns}`;
  const promise = fetchJson(url)
    .then((payload) => ({
      id: Number(payload.ID || mapId),
      name: payload.PlaceName?.Name || "",
      region: payload.PlaceNameRegion?.Name || "",
      place: payload.PlaceNameSub?.Name || "",
      sizeFactor: Number(payload.SizeFactor || 100),
      offsetX: Number(payload.OffsetX || 0),
      offsetY: Number(payload.OffsetY || 0),
    }))
    .catch((error) => {
      if (state.caches.map.get(mapId) === promise) state.caches.map.delete(mapId);
      debugLog(`[map:failed] mapId=${mapId} error=${error?.message || error}`);
      return null;
    });

  state.caches.map.set(mapId, promise);
  return promise;
}

export async function getNpcLocation(npcId, npc = null) {
  if (state.caches.npcLocation.has(npcId)) {
    return state.caches.npcLocation.get(npcId);
  }

  const promise = resolveNpcLocation(npcId, npc)
    .then((value) => {
      if (!value && state.caches.npcLocation.get(npcId) === promise) state.caches.npcLocation.delete(npcId);
      return value;
    })
    .catch((error) => {
      if (state.caches.npcLocation.get(npcId) === promise) state.caches.npcLocation.delete(npcId);
      throw error;
    });
  state.caches.npcLocation.set(npcId, promise);
  return promise;
}

export async function resolveNpcLocation(npcId, npc = null) {
  const levelLocation = await getNpcLevelLocation(npcId, npc?.mapId);
  if (levelLocation) {
    return levelLocation;
  }

  if (!npc?.nameEn) {
    return null;
  }

  return getNpcGarlandLocation(npcId, npc);
}

export async function getNpcLevelLocation(npcId, preferredMapId = null) {
  const query = encodeURIComponent(`+Object=${npcId}`);
  const fields = encodeURIComponent("Map.SizeFactor,Map.OffsetX,Map.OffsetY,X,Z,Type");
  const url = `https://v2.xivapi.com/api/search?sheets=Level&fields=${fields}&limit=12&query=${query}`;
  const payload = await fetchJson(url).catch((error) => {
    debugLog(`[npcLevel:failed] npcId=${npcId} error=${error?.message || error}`);
    return null;
  });
  const entries = (payload?.results || [])
    .map((entry) => mapLevelLocation(entry))
    .filter(Boolean);

  if (!entries.length) {
    return null;
  }

  const exactMap = preferredMapId
    ? entries.find((entry) => entry.mapId === preferredMapId)
    : null;
  return exactMap || entries[0];
}

export async function getNpcGarlandLocation(npcId, npc) {
  const url = `https://www.garlandtools.org/api/search.php?text=${encodeURIComponent(npc.nameEn)}`;
  const payload = await fetchJson(url).catch((error) => {
    debugLog(`[npcGarland:failed] npcId=${npcId} error=${error?.message || error}`);
    return null;
  });
  const match = pickGarlandNpcSearchResult(payload, npcId, npc);
  const coords = match?.obj?.c;
  if (!Array.isArray(coords) || coords.length < 2) {
    return null;
  }

  const x = Number(coords[0]);
  const y = Number(coords[1]);
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return null;
  }

  return {
    mapId: Number(match.obj.m || match.obj.map || 0) || null,
    coordinate: formatNpcCoordinate(x, y),
  };
}
