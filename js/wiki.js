import { MAX_SEARCH_QUERY_LENGTH, ICON_PROXY_ENDPOINT, LOCAL_ICON_PROXY_HOSTS } from "./state.js";
import { getItemAliasMeta, getPreferredItemNameById, resolveItemViaWikiFallback } from "./item-mapping.js";
import { escapeHtml, normalizeIconPath } from "./utils.js";

export async function openWikiSearch(query) {
  const text = String(query || "").trim().slice(0, MAX_SEARCH_QUERY_LENGTH);
  if (!text) {
    return;
  }

  const directWikiUrl = getSafeWikiUrl(text);
  if (directWikiUrl) {
    window.open(directWikiUrl, "_blank", "noopener,noreferrer");
    return;
  }

  const resolved = await resolveItemViaWikiFallback(text).catch(() => null);
  const target = getSafeWikiUrl(resolved?.url) || buildWikiSearchUrl(text);
  window.open(target, "_blank", "noopener,noreferrer");
}

export function getSafeWikiUrl(value) {
  try {
    const url = new URL(String(value || ""));
    return url.protocol === "https:" && url.hostname === "ff14.huijiwiki.com"
      ? url.href
      : "";
  } catch {
    return "";
  }
}

export function buildWikiSearchUrl(name) {
  const query = formatWikiSearchQuery(name);
  return `https://ff14.huijiwiki.com/index.php?search=${encodeURIComponent(query)}`;
}

export function buildWikiArticleUrl(name, namespace = "") {
  const title = formatWikiSearchQuery(name);
  const prefix = String(namespace || "").trim();
  const pageTitle = prefix ? `${prefix}:${title}` : title;
  return title
    ? `https://ff14.huijiwiki.com/wiki/${encodeURIComponent(pageTitle).replace(/%20/g, "_")}`
    : buildWikiSearchUrl(title);
}

export function formatWikiSearchQuery(value) {
  return String(value || "")
    .replace(/[\u200B\u200C\u200D\uFEFF]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\s*([（(])\s*/g, " $1")
    .replace(/\s*([）)])\s*/g, "$1 ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_SEARCH_QUERY_LENGTH);
}

export function renderRouteLink(id, name, type) {
  if (!id || !name) {
    return "";
  }
  const routeName = type === "item"
    ? getPreferredItemNameById(id, name)
    : name;
  return `<a class="route-link" href="?type=${encodeURIComponent(type)}&id=${encodeURIComponent(id)}&name=${encodeURIComponent(routeName)}">${escapeHtml(routeName)}</a>`;
}

export function renderExternalButton(url, label) {
  return `<a class="link-button" href="${escapeHtml(url)}" target="_blank" rel="noreferrer">${escapeHtml(label)}</a>`;
}

export function renderWikiOpenButton(query, label = "打开国服 Wiki") {
  return `<button type="button" class="link-button" data-wiki-search="${escapeHtml(query || "")}">${escapeHtml(label)}</button>`;
}

export function toIconUrl(iconPath) {
  if (!iconPath) {
    return "";
  }
  const proxyUrl = iconPathToProxyUrl(iconPath);
  if (proxyUrl) {
    return proxyUrl;
  }
  const normalized = normalizeIconPath(iconPath);
  if (normalized) {
    return iconPathToXivApiAssetUrl(normalized);
  }
  return "";
}

export function renderOverviewIcon(iconPath, alt) {
  const iconUrl = toIconUrl(iconPath);
  return iconUrl
    ? `<img src="${escapeHtml(iconUrl)}" alt="${escapeHtml(alt)}" loading="eager" decoding="async" referrerpolicy="no-referrer">`
    : "";
}

export function renderBackgroundIconStyle(iconPath) {
  const iconUrl = toIconUrl(iconPath);
  return iconUrl ? ` style="background-image:url('${escapeHtml(iconUrl)}')"` : "";
}

export function iconPathToXivApiAssetUrl(iconPath) {
  const normalized = normalizeIconPath(iconPath);
  if (!normalized) {
    return "";
  }
  const texPath = normalized.replace(/\.png$/i, ".tex");
  return `https://v2.xivapi.com/api/asset?path=${encodeURIComponent(`ui/icon/${texPath}`)}&format=png`;
}

export function iconPathToProxyUrl(iconPath) {
  const normalized = normalizeIconPath(iconPath);
  if (!normalized || !canUseLocalIconProxy()) {
    return "";
  }
  return `${window.location.origin}${ICON_PROXY_ENDPOINT}?path=${encodeURIComponent(normalized)}`;
}

export function canUseLocalIconProxy() {
  if (typeof window === "undefined" || !window.location) {
    return false;
  }
  return (window.location.protocol === "http:" || window.location.protocol === "https:")
    && LOCAL_ICON_PROXY_HOSTS.has(window.location.hostname);
}

export function resolveRankingIconUrl(iconPath) {
  return toIconUrl(iconPath);
}

export function getRankingIconFallbackUrls(row, primaryUrl) {
  const itemId = Number(row?.itemId || 0);
  const aliasMeta = itemId ? getItemAliasMeta(itemId) : null;
  const normalizedPath = [
    aliasMeta?.iconPath,
    aliasMeta?.IconPath,
    row?.iconPath,
    row?.IconPath,
    aliasMeta?.icon,
    aliasMeta?.iconUrl,
    aliasMeta?.IconUrl,
    row?.icon,
  ].map(normalizeIconPath).find(Boolean);
  const primary = String(primaryUrl || "");
  const urls = [];
  const addUrl = (url) => {
    if (url && url !== primary && !urls.includes(url)) {
      urls.push(url);
    }
  };
  if (normalizedPath) {
    addUrl(iconPathToXivApiAssetUrl(normalizedPath));
    addUrl(`https://cafemaker.wakingsands.com/i/${normalizedPath}`);
    addUrl(`https://xivapi.com/i/${normalizedPath}`);
  }
  if (primary.includes("cafemaker.wakingsands.com/i/")) {
    addUrl(primary.replace("https://cafemaker.wakingsands.com/i/", "https://xivapi.com/i/"));
  }
  if (primary.includes("xivapi.com/i/")) {
    addUrl(primary.replace("https://xivapi.com/i/", "https://cafemaker.wakingsands.com/i/"));
  }
  return urls;
}
