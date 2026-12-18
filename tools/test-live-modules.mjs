import assert from "node:assert/strict";
import fs from "node:fs";
import "../market-calculations.js";

globalThis.window = globalThis;
globalThis.document = { readyState: "loading", getElementById: () => ({}), addEventListener() {} };
globalThis.addEventListener = () => {};
await import("../app.js");
const { state, FETCH_LIMITS } = await import("../js/state.js");
const { getCatalogDetails } = await import("../js/catalog.js");
const { getSalesRanking } = await import("../js/sales-ranking.js");
const { getMarketRows, uploadAge } = await import("../js/market.js");
const { getLowestMarketPrice } = await import("../js/recipe-profit.js");
const { fetchJson } = await import("../js/net.js");

globalThis.fetch = async url => Response.json(JSON.parse(fs.readFileSync(new URL("../" + url, import.meta.url), "utf8")));
const { loadItemMapping, loadEnglishNames, resolveKnownItemAlias } = await import("../js/item-mapping.js");
const readAsset = globalThis.fetch;
let downloads = 0;
globalThis.fetch = async (url, options) => {
  if (url.includes("/items.json")) {
    downloads++;
    if (downloads === 1) throw new TypeError("connection reset");
  }
  return readAsset(url, options);
};
await loadItemMapping();
assert.equal(resolveKnownItemAlias("高山茶")?.itemId, 36060, "Chinese search must recover after an interrupted download");
assert.equal(resolveKnownItemAlias("秘银矿")?.itemId, 5114);
assert.equal(downloads, 2);
globalThis.fetch = readAsset;
await loadEnglishNames();
assert.equal(resolveKnownItemAlias("Tsai tou Vounou").itemId, 36060);
assert.equal(resolveKnownItemAlias("第四期重建用的特供硅砂（检）").itemId, 31999);
const salad = await getCatalogDetails(4682, FETCH_LIMITS);
const { loadDetails } = await import("../js/data-cache.js");
const { getGathering } = await import("../js/catalog.js");
const { getQuest, searchQuests, getQuestChainData } = await import("../js/quest.js");
assert.equal((await loadDetails())[4682][3], "高山萝卜沙拉");
assert.equal((await getGathering(5114,"秘银矿")).gather[0].bases[0].points[0].TerritoryType.PlaceName.Name, "南萨纳兰");
const quest = await getQuest(66358);
assert.equal(quest.Name, "虫肉很美味");
assert.equal((await searchQuests("虫肉很美味"))[0].ID, quest.ID);
assert.equal((await getQuestChainData(quest)).previous[0].ID, 66357);
assert.equal(quest.rewards.length, 4);
assert.equal(salad.craft[0].ID, 931);
assert.equal(salad.craft[0].AmountResult, 3);
assert.equal(salad.craft[0].ItemIngredient7TargetID, 7);
const carrot = await getCatalogDetails(4781, FETCH_LIMITS);
assert.ok(carrot.usage.some(row => row.ID === 931));
assert.ok(carrot.vendors.some(v => v.price === 19 && v.mapName && v.coordinate));

const ids = Array.from({ length: 201 }, (_, i) => i + 1);
state.caches.marketableItems = Promise.resolve(ids);
state.itemMappingById = new Map(ids.map(id => [id, { name: "物品" + id }]));
const scope = { value: "region:中国", name: "中国", type: "region", apiName: "中国", scopeLevel: "region" };
let requests = [], permanent = false;
globalThis.fetch = async url => {
  const batch = decodeURIComponent(url.split("/").pop()).split(",").map(Number);
  requests.push(batch);
  const results = batch.filter(id => id !== 42 || (!permanent && batch.length === 1))
    .map(itemId => ({ itemId, nq: { minListing: { region: { price: itemId } } } }));
  return Response.json({ results: [...results, ...results.slice(0, 1)], failedItems: [] });
};
const complete = await getSalesRanking(scope);
assert.ok(requests.every(batch => batch.length <= 100));
assert.ok(requests.some(batch => batch.length === 1 && batch[0] === 42));
assert.equal(complete.loadedItemCount, 201);
assert.equal(complete.highestPriceItem.itemId, 201);
state.caches.salesRanking.clear();
permanent = true;
const partial = await getSalesRanking(scope);
assert.equal(partial.failedBatchCount, 1);
assert.equal(partial.loadedItemCount, 200);
assert.equal(state.caches.salesRanking.size, 0);

state.dataCenters = [{ name: "陆行鸟", worlds: [1166] }];
const originalError = console.error;
try {
  console.error = () => {};
  globalThis.fetch = async () => new Response("", { status: 503 });
  assert.equal((await getMarketRows(1))[0].fetchFailed, true);
  await assert.rejects(getLowestMarketPrice(1, scope), /价格读取不完整/);
} finally {
  console.error = originalError;
}
globalThis.fetch = async () => Response.json({ listings: [] });
assert.equal((await getMarketRows(1))[0].minPrice, null);
assert.ok(!(await getMarketRows(1))[0].fetchFailed);
assert.match(uploadAge(1, 86400001), /可能过期/);
assert.doesNotMatch(uploadAge(1, 86400000), /可能过期/);
globalThis.fetch = async (_url, { signal }) => ({
  ok: true,
  json: () => new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, 200);
    signal.addEventListener("abort", () => { clearTimeout(timer); reject(signal.reason); });
  }),
});
await assert.rejects(fetchJson("/slow", { timeoutMs: 15 }), { name: "TimeoutError" });
console.log("ES modules, catalog, ranking, market recovery and body timeout passed");
