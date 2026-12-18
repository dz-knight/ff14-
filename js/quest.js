import { readAsset } from "./data-cache.js";
import { FETCH_LIMITS, dom, SEARCH_RESULT_LIMIT, MAX_SEARCH_QUERY_LENGTH } from "./state.js";
import { escapeHtml, formatNumber, formatQuestCoordinate, wrapCard, normalizeSearchKey } from "./utils.js";
import { renderBackgroundIconStyle, renderOverviewIcon, renderRouteLink, renderWikiOpenButton } from "./wiki.js";

let pendingQuests;
export function loadQuests() {
  pendingQuests ??= readAsset("quests", rows => Array.isArray(rows) && rows.length &&
    rows.every(row => row.ID && row.Name && Array.isArray(row.Previous) && Array.isArray(row.rewards)))
    .then(rows => {
      const quests = new Map(rows.map(q => [q.ID, { ...q, key: normalizeSearchKey(q.Name), next: [] }]));
      const rewards = new Map();
      for (const q of quests.values()) {
        for (const id of q.Previous) quests.get(id)?.next.push(q.ID);
        for (const reward of q.rewards) {
          if (!rewards.has(reward.item)) rewards.set(reward.item, new Set());
          rewards.get(reward.item).add(q);
        }
      }
      return { quests, rewards };
    }).catch(error => { pendingQuests = null; throw error; });
  return pendingQuests;
}

export async function getQuest(questId) {
  const id = Number(questId);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error("任务 ID 无效");
  const quest = (await loadQuests()).quests.get(id);
  if (!quest) throw new Error(`国服任务库没有收录任务 #${id}`);
  return quest;
}

export async function getQuestChainData(quest) {
  const { quests } = await loadQuests();
  function traverse(field) {
    const seen = new Set([quest.ID]);
    const queue = [...quest[field]];
    const result = [];
    for (let i = 0; i < queue.length && result.length < FETCH_LIMITS.questChain; i++) {
      const row = quests.get(queue[i]);
      if (!row || seen.has(row.ID)) continue;
      seen.add(row.ID);
      result.push(row);
      queue.push(...row[field]);
    }
    return result;
  }
  return { previous: traverse("Previous"), next: traverse("next") };
}

export function renderQuestOverview(quest) {
  const questName = quest.Name || quest.Name_en || `#${quest.ID}`;
  const iconMarkup = renderOverviewIcon(quest.Icon, questName);
  const region = quest.IssuerLocation?.Map?.PlaceNameRegion?.Name || quest.IssuerLocation?.PlaceName?.Name || "未知区域";
  const mapName = quest.IssuerLocation?.Map?.PlaceName?.Name || "未知地图";
  const issuer = quest.IssuerStart?.Name || "未知发布者";
  const location = quest.IssuerLocation?.PlaceName?.Name || "未公开";
  const coordinateText = formatQuestCoordinate(quest.IssuerLocation);
  const tags = [
    `<span class="tag">任务</span>`,
    `<span class="tag">${escapeHtml(quest.JournalGenre?.Name || "任务线")}</span>`,
    `<span class="tag">等级 ${escapeHtml(quest.ClassJobLevel0 || 0)}</span>`,
  ].join("");

  const markup = `
    <div class="overview">
      <div class="overview__icon">
        ${iconMarkup}
      </div>
      <div class="overview__meta">
        <div class="overview__title">
          <h3>${escapeHtml(questName)}</h3>
          <span class="overview__subtitle">任务 #${quest.ID}</span>
        </div>
        <div class="tag-row">${tags}</div>
        <p class="overview__description">
          发布 NPC：${escapeHtml(issuer)}<br>
          区域：${escapeHtml(region)} / ${escapeHtml(mapName)}${location && location !== "未公开" ? ` / ${escapeHtml(location)}` : ""}<br>
          地图坐标：${escapeHtml(coordinateText)}<br>
          ${quest.Description ? escapeHtml(quest.Description) : "完整流程可查看国服 Wiki。"}
        </p>
        <div class="link-row">
          <a class="link-button" href="?type=quest&id=${encodeURIComponent(quest.ID)}&name=${encodeURIComponent(quest.Name || quest.Name_en || "")}">当前任务详情</a>
          ${renderWikiOpenButton(quest.Name || quest.Name_en)}
        </div>
      </div>
    </div>
  `;

  dom.itemOverview.innerHTML = wrapCard("任务详情", questName, markup);
}

export function renderQuestPanels(quest, questChain) {
  const region = quest.IssuerLocation?.Map?.PlaceNameRegion?.Name || "未知区域";
  const mapName = quest.IssuerLocation?.Map?.PlaceName?.Name || "未知地图";
  const location = quest.IssuerLocation?.PlaceName?.Name || "未公开";
  const issuer = quest.IssuerStart?.Name || "未知发布者";
  const rewards = quest.rewards.map(r => ({
    kind: r.optional ? "optional" : "fixed", name: r.name, itemId: r.item, amount: r.count || 1,
  }));
  const fixedRewards = rewards.filter((reward) => reward.kind === "fixed");
  const optionalRewards = rewards.filter((reward) => reward.kind === "optional");

  dom.marketOverview.innerHTML = wrapCard("任务面板", "任务信息", `
    <div class="market-overview-grid">
      <div class="metric-card">
        <div class="metric-card__label">任务等级</div>
        <div class="metric-card__value">${escapeHtml(quest.ClassJobLevel0 || 0)}</div>
        <div class="metric-card__detail">${escapeHtml(quest.JournalGenre?.Name || "任务")}</div>
      </div>
      <div class="metric-card">
        <div class="metric-card__label">发布 NPC</div>
        <div class="metric-card__value">${escapeHtml(issuer)}</div>
        <div class="metric-card__detail">${escapeHtml(region)} / ${escapeHtml(mapName)} / ${escapeHtml(location)}</div>
      </div>
      <div class="metric-card">
        <div class="metric-card__label">地图坐标</div>
        <div class="metric-card__value">${escapeHtml(formatQuestCoordinate(quest.IssuerLocation))}</div>
        <div class="metric-card__detail">基于任务发布点坐标换算。</div>
      </div>
    </div>
  `);

  dom.obtainPanel.innerHTML = wrapCard("任务链", "前后置任务", `
    <div class="section-stack">
      <div class="source-card">
        <h3 class="source-card__title">前置任务链</h3>
        <div class="source-card__meta">${renderQuestChainList(questChain.previous, "未记录前置任务")}</div>
      </div>
      <div class="source-card">
        <h3 class="source-card__title">后续任务链</h3>
        <div class="source-card__meta">${renderQuestChainList(questChain.next, "未记录后续任务")}</div>
      </div>
    </div>
  `);

  dom.craftPanel.innerHTML = wrapCard("任务奖励", "奖励内容", `
    <div class="section-stack">
      <div class="source-card">
        <h3 class="source-card__title">固定奖励</h3>
        <div class="source-card__meta">${fixedRewards.length ? renderQuestRewardList(fixedRewards) : "无固定道具奖励"}</div>
      </div>
      <div class="source-card">
        <h3 class="source-card__title">可选奖励</h3>
        <div class="source-card__meta">${optionalRewards.length ? renderQuestRewardList(optionalRewards) : "无可选道具奖励"}</div>
      </div>
      <div class="source-card">
        <h3 class="source-card__title">其他奖励</h3>
        <div class="source-card__meta">经验系数 ${escapeHtml(quest.ExpFactor || 0)} / 金币 ${formatNumber(quest.GilReward || 0)}</div>
      </div>
    </div>
  `);

  dom.usagePanel.innerHTML = wrapCard("任务操作", "可跳转页面", `
    <div class="section-stack">
      <div class="source-card">
        <h3 class="source-card__title">继续搜索相关内容</h3>
        <div class="link-row">
          <a class="link-button" href="?q=${encodeURIComponent(quest.Name || quest.Name_en || "")}">重新搜索同名内容</a>
          ${renderWikiOpenButton(quest.Name || quest.Name_en)}
        </div>
      </div>
    </div>
  `);
}

export function renderQuestRewardList(rewards) {
  return `
    <div class="ingredient-list">
      ${rewards.map((reward) => `
        <div class="ingredient">
          <span class="ingredient__name">${renderRouteLink(reward.itemId, reward.name, "item") || escapeHtml(reward.name)}</span>
          <span class="ingredient__amount">x${reward.amount}</span>
        </div>
      `).join("")}
    </div>
  `;
}

export function renderQuestChainList(quests, emptyText) {
  if (!quests.length) {
    return emptyText;
  }

  return `
    <div class="ingredient-list">
      ${quests.map((quest) => `
        <div class="ingredient">
          <span class="ingredient__name">${renderRouteLink(quest.ID, quest.Name, "quest") || escapeHtml(quest.Name || `任务 #${quest.ID}`)}</span>
          <span class="ingredient__amount">Lv.${quest.ClassJobLevel0 || 0}</span>
        </div>
      `).join("")}
    </div>
  `;
}

export function renderQuestReferenceCard(quest) {
  return `
    <div class="usage-result">
      <div class="usage-result__header">
        <div class="usage-result__icon"${renderBackgroundIconStyle(quest.Icon)}></div>
        <div class="usage-result__body">
          <div class="usage-result__name">${renderRouteLink(quest.ID, quest.Name, "quest") || escapeHtml(quest.Name)}</div>
          <div class="usage-result__meta">${escapeHtml(quest.JournalGenre?.Name || "任务")} · 等级 ${escapeHtml(quest.ClassJobLevel0 || 0)}</div>
        </div>
      </div>
    </div>
  `;
}

export async function searchQuests(keyword) {
  const key = normalizeSearchKey(keyword);
  if (!key) return [];
  const { quests } = await loadQuests();
  return Array.from(quests.values()).filter(q => q.key.includes(key))
    .sort((a,b) => Number(b.key === key) - Number(a.key === key) || a.Name.length - b.Name.length)
    .slice(0, SEARCH_RESULT_LIMIT);
}

export function parseQuestSearchIntent(keyword) {
  const text = String(keyword || "").trim();
  const match = text.match(/^(?:任务[:：# ]?|(?:quest|q)(?:[:：# ]|(?=\d)))(.+)$/i);
  if (!match) {
    return { directQuestId: null, forceQuestKeyword: null };
  }

  const payload = match[1].trim();
  if (/^\d{3,}$/.test(payload)) {
    const questId = Number(payload);
    return Number.isSafeInteger(questId) && questId > 0
      ? { directQuestId: questId, forceQuestKeyword: null }
      : { directQuestId: null, forceQuestKeyword: payload.slice(0, MAX_SEARCH_QUERY_LENGTH) };
  }

  return { directQuestId: null, forceQuestKeyword: payload.slice(0, MAX_SEARCH_QUERY_LENGTH) };
}
