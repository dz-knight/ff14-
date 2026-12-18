import { getPreferredItemName } from "./item-mapping.js";
import { flattenLinkValues, flattenRawLinkValues, formatPrice, formatShopLocation, uniqueNumbers } from "./utils.js";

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
