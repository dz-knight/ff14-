export function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function jsonString(value) {
  return JSON.stringify(String(value ?? ""));
}

export function formatPrice(value) {
  return value == null ? "暂无" : `${Number(value).toLocaleString("zh-CN")} Gil`;
}

export function formatNumber(value) {
  return Number(value || 0).toLocaleString("zh-CN");
}

export function formatTime(epochMs) {
  if (!epochMs) {
    return "暂无";
  }
  const date = new Date(epochMs);
  if (Number.isNaN(date.getTime())) {
    return "暂无";
  }
  return date.toLocaleString("zh-CN", {
    hour12: false,
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function normalizeSearchKey(value) {
  return String(value || "")
    .normalize("NFKC")
    .replace(/[壹壱]/g, "一")
    .replace(/[贰貳弐]/g, "二")
    .replace(/[叁參参]/g, "三")
    .replace(/肆/g, "四")
    .replace(/伍/g, "五")
    .replace(/[陆陸]/g, "六")
    .replace(/柒/g, "七")
    .replace(/捌/g, "八")
    .replace(/玖/g, "九")
    .replace(/拾/g, "十")
    .replace(/\s+/g, "")
    .trim()
    .toLowerCase();
}

export function normalizeIconPath(iconPath) {
  if (!iconPath) {
    return "";
  }

  let value = String(iconPath).trim();
  if (!value) {
    return "";
  }

  try {
    if (/^https?:\/\//i.test(value)) {
      const iconUrl = new URL(value);
      value = iconUrl.hostname === "v2.xivapi.com" && iconUrl.pathname === "/api/asset"
        ? (iconUrl.searchParams.get("path") || "")
        : iconUrl.pathname;
    }
  } catch {
    // Keep the original value and let the path validation reject invalid input.
  }

  value = value
    .replace(/\\/g, "/")
    .replace(/^https?:\/\/[^/]+/i, "")
    .split("?")[0]
    .split("#")[0]
    .replace(/^\/+/, "")
    .replace(/^i\//i, "")
    .replace(/^ui\/icon\//i, "")
    .replace(/\.tex$/i, ".png");

  try {
    value = decodeURIComponent(value);
  } catch {
    // Ignore malformed escapes; validation below will reject unsafe paths.
  }

  return /^\d{6}\/\d{6}\.png$/i.test(value) ? value : "";
}

export function uniqueNumbers(values) {
  return [...new Set(values
    .map(Number)
    .filter((value) => Number.isSafeInteger(value) && value > 0))];
}

export function chunkArray(values, size) {
  const chunkSize = Math.max(1, Number(size) || 1);
  const chunks = [];
  for (let index = 0; index < values.length; index += chunkSize) {
    chunks.push(values.slice(index, index + chunkSize));
  }
  return chunks;
}

export function flattenLinkValues(value) {
  if (!value) {
    return [];
  }
  if (Array.isArray(value)) {
    return value.flatMap(flattenLinkValues);
  }
  if (typeof value === "object") {
    return Object.values(value).flatMap(flattenLinkValues);
  }
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric > 0 ? [numeric] : [];
}

export function flattenRawLinkValues(value) {
  if (!value) {
    return [];
  }
  if (Array.isArray(value)) {
    return value.flatMap(flattenRawLinkValues);
  }
  if (typeof value === "object") {
    return Object.values(value).flatMap(flattenRawLinkValues);
  }
  return [value];
}

export function flattenLinkObject(object, keyPattern) {
  if (!object) {
    return [];
  }
  const values = [];
  for (const [key, value] of Object.entries(object)) {
    if (keyPattern && !keyPattern.test(key)) {
      continue;
    }
    values.push(...flattenLinkValues(value));
  }
  return values;
}

export function toMapCoordinate(value, scale, offset) {
  const scaled = scale / 100;
  return ((41 / scaled) * ((((value + offset) * scaled) + 1024) / 2048)) + 1;
}

export function formatNpcCoordinate(x, y) {
  return `X:${Number(x).toFixed(1)} Y:${Number(y).toFixed(1)}`;
}

export function formatQuestCoordinate(location) {
  if (!location?.Map) {
    return "未公开";
  }

  const rawX = Number(location.X);
  const rawY = Number(location.Y);
  const scale = Number(location.Map.SizeFactor || 100);
  const offsetX = Number(location.Map.OffsetX || 0);
  const offsetY = Number(location.Map.OffsetY || 0);

  if (!Number.isFinite(rawX) || !Number.isFinite(rawY)) {
    return "未公开";
  }

  const x = toMapCoordinate(rawX, scale, offsetX);
  const y = toMapCoordinate(rawY, scale, offsetY);
  return `X:${x.toFixed(1)} Y:${y.toFixed(1)}`;
}

export function formatShopLocation(source) {
  const location = [source.regionName, source.mapName, source.placeName]
    .filter(Boolean)
    .filter((value, index, list) => list.indexOf(value) === index)
    .join(" / ");
  return [location, source.coordinate].filter(Boolean).join(" / ");
}

export function mapLevelLocation(entry) {
  const fields = entry?.fields || {};
  const rawX = Number(fields.X);
  const rawY = Number(fields.Z);
  const mapId = Number(fields.Map?.value || fields.Map?.row_id || fields.Map || 0) || null;
  const mapFields = fields.Map?.fields || {};
  const scale = Number(mapFields.SizeFactor || 100);
  const offsetX = Number(mapFields.OffsetX || 0);
  const offsetY = Number(mapFields.OffsetY || 0);

  if (!Number.isFinite(rawX) || !Number.isFinite(rawY)) {
    return null;
  }

  const x = toMapCoordinate(rawX, scale, offsetX);
  const y = toMapCoordinate(rawY, scale, offsetY);
  return {
    mapId,
    rawX,
    rawY,
    coordinate: formatNpcCoordinate(x, y),
  };
}

export function pickGarlandNpcSearchResult(payload, npcId, npc) {
  const candidates = Array.isArray(payload)
    ? payload
    : Array.isArray(payload?.value)
    ? payload.value
    : (payload?.type === "npc" ? [payload] : []);
  const normalizedName = normalizeSearchKey(npc?.nameEn || npc?.name || "");
  return candidates.find((entry) => Number(entry?.id || entry?.obj?.i || 0) === Number(npcId))
    || candidates.find((entry) => entry?.type === "npc" && normalizeSearchKey(entry?.obj?.n || "") === normalizedName)
    || candidates.find((entry) => entry?.type === "npc" && Array.isArray(entry?.obj?.c));
}

export function collectRecipeIngredients(recipe) {
  const list = [];
  for (let index = 0; index < 8; index += 1) {
    const item = recipe[`ItemIngredient${index}`];
    const amount = Number(recipe[`AmountIngredient${index}`] || 0);
    const itemId = Number(recipe[`ItemIngredient${index}TargetID`] || 0);
    if (!item?.Name || !amount) {
      continue;
    }
    list.push({ name: item.Name, amount, itemId });
  }
  return list;
}

export function collectQuestRewards(quest) {
  const rewards = [];

  for (let index = 0; index <= 6; index += 1) {
    const reward = quest[`ItemReward${index}`];
    const targetId = quest[`ItemReward${index}TargetID`];
    const count = Number(quest[`ItemCountReward${index}`] || 0);
    if (reward?.Name && targetId) {
      rewards.push({
        kind: "fixed",
        name: reward.Name,
        itemId: targetId,
        amount: count || 1,
      });
    }
  }

  for (let index = 0; index <= 4; index += 1) {
    const reward = quest[`OptionalItemReward${index}`];
    const targetId = quest[`OptionalItemReward${index}TargetID`];
    const count = Number(quest[`OptionalItemCountReward${index}`] || 0);
    if (reward?.Name && targetId) {
      rewards.push({
        kind: "optional",
        name: reward.Name,
        itemId: targetId,
        amount: count || 1,
      });
    }
  }

  return rewards;
}

export function summarizeSourceLinks(links) {
  const mapping = {
    RetainerTaskNormal: "雇员探险",
    CompanyCraftSupplyItem: "部队工房",
    GCSupplyDuty: "军票筹备",
    LeveRewardItemGroup: "理符 / 奖励组",
    GilShopItem: "商店售卖",
    SpecialShop: "特殊商店",
    GatheringItem: "采集系统",
    Recipe: "制作系统",
  };

  const list = [];
  for (const [key, value] of Object.entries(links)) {
    if (key === "Recipe" || key === "GatheringItem" || key === "GilShopItem" || key === "SpecialShop") {
      continue;
    }
    const count = flattenLinkValues(value).length;
    if (count > 0) {
      list.push({
        label: mapping[key] || key,
        count,
        ids: uniqueNumbers(flattenLinkValues(value)),
      });
    }
  }
  return list.sort((left, right) => right.count - left.count);
}

export function wrapCard(eyebrow, title, body) {
  return `
    <div class="card__header">
      <div>
        <p class="card__eyebrow">${escapeHtml(eyebrow)}</p>
        <h2>${escapeHtml(title)}</h2>
      </div>
    </div>
    ${body}
  `;
}
