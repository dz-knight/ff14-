import { readAsset, loadGathering } from "./data-cache.js";
import { state } from "./state.js";
import { formatNpcCoordinate } from "./utils.js";

let pending;
export function loadCatalog() {
  pending ??= readAsset("catalog", data => data?.version === 1 && data.names && data.shops &&
    data.prices && data.vendors && Array.isArray(data.recipes) && data.recipes.length > 0)
    .then(indexCatalog).catch(error => { pending = null; throw error; });
  return pending;
}

function indexCatalog(data) {
  if (data.version !== 1 || !Array.isArray(data.recipes) || !data.shops || !data.vendors || !data.names || !data.prices) {
    throw new Error("物品关联资料格式无效");
  }
  const craft = new Map(), usage = new Map();
  function add(index, id, row) {
    if (!index.has(id)) index.set(id, []);
    index.get(id).push(row);
  }
  for (const row of data.recipes) {
    add(craft, row[1], row);
    for (let i = 0; i < row[5].length; i += 2) add(usage, row[5][i], row);
  }
  return { ...data, craft, usage };
}

export function expandRecipe([ID, result, AmountResult, job, level, materials], names) {
  function item(id) {
    const meta = state.itemMappingById?.get(id);
    return { ID: id, Name: meta?.name || names[id] || `物品 #${id}`, Icon: meta?.icon || "" };
  }
  const recipe = {
    ID, AmountResult, ItemResultTargetID: result, ItemResult: item(result),
    CraftType: { Name: job }, RecipeLevelTable: { ClassJobLevel: level },
  };
  for (let i = 0; i < materials.length; i += 2) {
    const id = materials[i];
    recipe[`ItemIngredient${i / 2}TargetID`] = id;
    recipe[`ItemIngredient${i / 2}`] = item(id);
    recipe[`AmountIngredient${i / 2}`] = materials[i + 1];
  }
  return recipe;
}

export async function getCatalogDetails(id, limits) {
  const data = await loadCatalog();
  const craft = data.craft.get(id) || [];
  const usage = data.usage.get(id) || [];
  const shopIds = data.shops[id] || [];
  const price = data.prices[id] || null;
  const vendors = shopIds.flatMap(shopId => (data.vendors[shopId] || []).map(npc => ({
    ...npc, shopId, price, coordinate: formatNpcCoordinate(npc.x, npc.y),
  })));
  return {
    craft: craft.slice(0, limits.craftRecipes).map(row => expandRecipe(row, data.names)),
    usage: usage.slice(0, limits.usageRecipes).map(row => expandRecipe(row, data.names)),
    craftCount: craft.length, usageCount: usage.length, shopIds, price,
    vendors: vendors.slice(0, limits.shopSources),
  };
}

export async function getGathering(id, name) {
  const { byItem, metadata } = await loadGathering();
  const points = byItem[id] || [];
  const gather = points.length ? [{
    entry: { Item: { Name: name }, GatheringItemLevel: { GatheringItemLevel: points[0].rank } },
    bases: points.map(p => ({
      GatheringType: { Name: p.type }, GatheringLevel: p.level,
      points: [{ TerritoryType: { PlaceName: { Name: p.zone } }, PlaceName: { Name: p.place } }],
    })),
  }] : [];
  return { gather, meta: metadata[id] };
}
