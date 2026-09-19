import { normalizeSearchKey } from "./utils.js";

export const ENCYCLOPEDIA_API = "https://cafemaker.wakingsands.com";
export const MARKET_API = "https://universalis.app/api/v2";
export const DEFAULT_ITEM_ID = 5114;
export const DEFAULT_ITEM_NAME = "秘银矿";
export const CN_REGION_NAME = "中国";
export const SEARCH_HISTORY_KEY = "ff14_market_search_history_v1";
export const SEARCH_HISTORY_LIMIT = 12;
export const DEBUG_LOG_KEY = "ff14_market_debug_log_v1";
export const THEME_PREFERENCE_KEY = "ff14_market_theme_v1";
export const SALES_RANKING_STORAGE_KEY = "ff14_market_sales_ranking_cache_v2";
export const DEFAULT_THEME_COLOR = "#bb6b1f";
export const SALES_RANKING_LIMIT = 30;
export const SALES_RANKING_BATCH_SIZE = 900;
export const SALES_RANKING_CONCURRENCY = 6;
export const SALES_RANKING_BATCH_TIMEOUT_MS = 20000;
export const SALES_RANKING_TAX_RATE = 0.05;
export const SALES_RANKING_CACHE_TTL_MS = 2 * 60 * 1000;
export const SALES_RANKING_STORAGE_TTL_MS = 5 * 60 * 1000;
export const MARKET_CACHE_TTL_MS = 60 * 1000;
export const SEARCH_RESULT_LIMIT = 50;
export const SEARCH_REMOTE_TIMEOUT_MS = 4000;
export const MAX_SEARCH_QUERY_LENGTH = 256;
export const DEFAULT_FETCH_TIMEOUT_MS = 15000;
export const WIKI_RESOLVER_TIMEOUT_MS = 45000;
export const ICON_PROXY_ENDPOINT = "/__icon";
export const LOCAL_ICON_PROXY_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

export const FETCH_LIMITS = {
  usageRecipes: 120,
  craftRecipes: 40,
  gatherItems: 24,
  relatedQuests: 16,
  shopSources: 12,
  shopNpcsPerShop: 4,
  questChain: 32,
};

// CN-name aliases that differ from the canonical client name now live in
// data/item_aliases.json and are loaded at runtime by item-mapping.js, so a
// naming discrepancy is a data edit rather than a code release. These stay
// mutable because they are populated after the JSON file is fetched.
export const KNOWN_ITEM_ALIASES = {};

export const NORMALIZED_KNOWN_ITEM_ALIASES = {};

export const KNOWN_ITEM_ALIASES_BY_ID = new Map();

// Merge a {query: alias} map (e.g. from data/item_aliases.json) into the
// runtime alias indexes. Called once during loadItemMapping.
export function registerItemAliases(aliasesByQuery) {
  for (const [query, value] of Object.entries(aliasesByQuery || {})) {
    if (!query || !value) continue;
    KNOWN_ITEM_ALIASES[query] = value;
    const normalized = normalizeSearchKey(query);
    if (normalized) {
      NORMALIZED_KNOWN_ITEM_ALIASES[normalized] = value;
    }
    const itemId = Number(value.itemId);
    if (Number.isSafeInteger(itemId) && itemId > 0) {
      KNOWN_ITEM_ALIASES_BY_ID.set(itemId, { ...value, fast: true });
    }
  }
}

export const state = {
  dataCenters: [],
  worlds: [],
  worldMap: new Map(),
  selectedRegion: "全部",
  currentEntity: null,
  entityLoadToken: 0,
  currentWorldRows: [],
  marketStatus: "idle",
  searchToken: 0,
  searchTimer: null,
  pendingWikiResolve: new Map(),
  resolvedAliases: new Map(),
  resolvedQueries: new Map(),
  selectedMarketQuality: "all",
  salesRankingMode: "price",
  salesRankingScope: "region:中国",
  salesRankingToken: 0,
  currentSalesRanking: null,
  currentCraftRecipes: new Map(),
  themeMode: "light",
  themeColor: DEFAULT_THEME_COLOR,
  caches: {
    item: new Map(),
    quest: new Map(),
    recipe: new Map(),
    gatherItem: new Map(),
    gatherBase: new Map(),
    gatherPoint: new Map(),
    market: new Map(),
    search: new Map(),
    shopSource: new Map(),
    shopNpc: new Map(),
    npcLocation: new Map(),
    npc: new Map(),
    map: new Map(),
    marketableItems: null,
    salesRanking: new Map(),
  },
};

export const dom = {
  bootStatus: document.getElementById("boot-status"),
  searchInput: document.getElementById("item-search"),
  searchButton: document.getElementById("search-button"),
  searchResults: document.getElementById("search-results"),
  searchHistory: document.getElementById("search-history"),
  themeSwitch: document.getElementById("theme-switch"),
  themeColorPicker: document.getElementById("theme-color-picker"),
  themeRgbInput: document.getElementById("theme-rgb-input"),
  themeRgbApply: document.getElementById("theme-rgb-apply"),
  worldFilter: document.getElementById("world-filter"),
  priceTableBody: document.getElementById("price-table-body"),
  itemOverview: document.getElementById("item-overview"),
  marketOverview: document.getElementById("market-overview"),
  salesRankingPanel: document.getElementById("sales-ranking-panel"),
  salesRankingScope: document.getElementById("sales-ranking-scope"),
  salesRankingButton: document.getElementById("load-sales-ranking"),
  salesRankingStatus: document.getElementById("sales-ranking-status"),
  salesRankingSummary: document.getElementById("sales-ranking-summary"),
  salesRankingTabs: document.getElementById("sales-ranking-tabs"),
  salesRankingTableBody: document.getElementById("sales-ranking-table-body"),
  obtainPanel: document.getElementById("obtain-panel"),
  craftPanel: document.getElementById("craft-panel"),
  usagePanel: document.getElementById("usage-panel"),
  regionFilters: document.getElementById("region-filters"),
  resultTemplate: document.getElementById("result-item-template"),
};

export const recipeColumns = [
  "ID",
  "AmountResult",
  "CraftType.Name",
  "RecipeLevelTable.ClassJobLevel",
  "ItemResult.Name",
  "ItemResult.Icon",
  "ItemResultTargetID",
  "AmountIngredient0",
  "AmountIngredient1",
  "AmountIngredient2",
  "AmountIngredient3",
  "AmountIngredient4",
  "AmountIngredient5",
  "AmountIngredient6",
  "AmountIngredient7",
  "ItemIngredient0.Name",
  "ItemIngredient1.Name",
  "ItemIngredient2.Name",
  "ItemIngredient3.Name",
  "ItemIngredient4.Name",
  "ItemIngredient5.Name",
  "ItemIngredient6.Name",
  "ItemIngredient7.Name",
  "ItemIngredient0.Icon",
  "ItemIngredient1.Icon",
  "ItemIngredient2.Icon",
  "ItemIngredient3.Icon",
  "ItemIngredient4.Icon",
  "ItemIngredient5.Icon",
  "ItemIngredient6.Icon",
  "ItemIngredient7.Icon",
  "ItemIngredient0TargetID",
  "ItemIngredient1TargetID",
  "ItemIngredient2TargetID",
  "ItemIngredient3TargetID",
  "ItemIngredient4TargetID",
  "ItemIngredient5TargetID",
  "ItemIngredient6TargetID",
  "ItemIngredient7TargetID",
];

export const questColumns = [
  "ID",
  "Name",
  "Name_en",
  "Name_ja",
  "Icon",
  "ClassJobLevel0",
  "GilReward",
  "ExpFactor",
  "JournalGenre.Name",
  "IssuerStart.Name",
  "IssuerLocation.PlaceName.Name",
  "IssuerLocation.Map.PlaceName.Name",
  "IssuerLocation.Map.PlaceNameRegion.Name",
  "IssuerLocation.Map.SizeFactor",
  "IssuerLocation.Map.OffsetX",
  "IssuerLocation.Map.OffsetY",
  "IssuerLocation.X",
  "IssuerLocation.Y",
  "PreviousQuest0.Name",
  "PreviousQuest0TargetID",
  "PreviousQuest1.Name",
  "PreviousQuest1TargetID",
  "PreviousQuest2.Name",
  "PreviousQuest2TargetID",
  "NextQuest.Name",
  "NextQuestTargetID",
  "ItemReward0.Name",
  "ItemReward0TargetID",
  "ItemReward1.Name",
  "ItemReward1TargetID",
  "ItemReward2.Name",
  "ItemReward2TargetID",
  "ItemReward3.Name",
  "ItemReward3TargetID",
  "ItemReward4.Name",
  "ItemReward4TargetID",
  "ItemReward5.Name",
  "ItemReward5TargetID",
  "ItemReward6.Name",
  "ItemReward6TargetID",
  "ItemCountReward0",
  "ItemCountReward1",
  "ItemCountReward2",
  "ItemCountReward3",
  "ItemCountReward4",
  "ItemCountReward5",
  "ItemCountReward6",
  "OptionalItemReward0.Name",
  "OptionalItemReward0TargetID",
  "OptionalItemReward1.Name",
  "OptionalItemReward1TargetID",
  "OptionalItemReward2.Name",
  "OptionalItemReward2TargetID",
  "OptionalItemReward3.Name",
  "OptionalItemReward3TargetID",
  "OptionalItemReward4.Name",
  "OptionalItemReward4TargetID",
  "OptionalItemCountReward0",
  "OptionalItemCountReward1",
  "OptionalItemCountReward2",
  "OptionalItemCountReward3",
  "OptionalItemCountReward4",
  "Description",
];
