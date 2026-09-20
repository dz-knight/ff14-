import { ENCYCLOPEDIA_API, SEARCH_RESULT_LIMIT, SEARCH_REMOTE_TIMEOUT_MS, MAX_SEARCH_QUERY_LENGTH } from "./state.js";
import { debugLog } from "./debug-log.js";
import { fetchJson } from "./net.js";
import { FETCH_LIMITS, dom, questColumns, state } from "./state.js";
import { collectQuestRewards, escapeHtml, formatNumber, formatQuestCoordinate, wrapCard } from "./utils.js";
import { renderBackgroundIconStyle, renderOverviewIcon, renderRouteLink, renderWikiOpenButton } from "./wiki.js";

export async function getQuest(questId) {
  questId = Number(questId);
  if (!Number.isSafeInteger(questId) || questId <= 0) {
    throw new Error("任务 ID 无效");
  }
  if (!state.caches.quest.has(questId)) {
    const columns = encodeURIComponent(questColumns.join(","));
    const url = `${ENCYCLOPEDIA_API}/quest/${questId}?language=chs&columns=${columns}`;
    const promise = fetchJson(url).then((payload) => {
      const returnedId = Number(payload?.ID);
      if (!Number.isSafeInteger(returnedId) || returnedId !== questId) {
        throw new Error(`任务 #${questId} 的数据格式无效`);
      }
      return payload;
    }).catch((error) => {
      if (state.caches.quest.get(questId) === promise) {
        state.caches.quest.delete(questId);
      }
      throw error;
    });
    state.caches.quest.set(questId, promise);
  }
  return state.caches.quest.get(questId);
}

export async function getQuestChainData(quest) {
  const previous = [];
  const next = [];
  const rootQuestId = Number(quest.ID);
  const visitedPrevious = new Set([rootQuestId]);
  const visitedNext = new Set([rootQuestId]);

  await collectPreviousQuestChain(quest, previous, visitedPrevious);
  await collectNextQuestChain(quest, next, visitedNext);

  return {
    previous: previous.reverse(),
    next,
  };
}

export async function collectPreviousQuestChain(quest, target, visited) {
  if (target.length >= FETCH_LIMITS.questChain) {
    return;
  }
  const previousCandidates = [
    { id: quest.PreviousQuest0TargetID, name: quest.PreviousQuest0?.Name },
    { id: quest.PreviousQuest1TargetID, name: quest.PreviousQuest1?.Name },
    { id: quest.PreviousQuest2TargetID, name: quest.PreviousQuest2?.Name },
  ]
    .map((entry) => ({ ...entry, id: Number(entry.id) }))
    .filter((entry) => Number.isSafeInteger(entry.id) && entry.id > 0 && !visited.has(entry.id));

  for (const entry of previousCandidates) {
    if (target.length >= FETCH_LIMITS.questChain) break;
    visited.add(entry.id);
    const previousQuest = await getQuest(entry.id);
    await collectPreviousQuestChain(previousQuest, target, visited);
    target.push(previousQuest);
  }
}

export async function collectNextQuestChain(quest, target, visited) {
  if (target.length >= FETCH_LIMITS.questChain) {
    return;
  }
  const nextId = Number(quest.NextQuestTargetID);
  if (!Number.isSafeInteger(nextId) || nextId <= 0 || visited.has(nextId)) {
    return;
  }

  visited.add(nextId);
  const nextQuest = await getQuest(nextId);
  target.push(nextQuest);
  await collectNextQuestChain(nextQuest, target, visited);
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
          <span class="overview__subtitle">${escapeHtml(quest.Name_en || "无英文名")} / ${escapeHtml(quest.Name_ja || "无日文名")}</span>
        </div>
        <div class="tag-row">${tags}</div>
        <p class="overview__description">
          发布 NPC：${escapeHtml(issuer)}<br>
          区域：${escapeHtml(region)} / ${escapeHtml(mapName)}${location && location !== "未公开" ? ` / ${escapeHtml(location)}` : ""}<br>
          地图坐标：${escapeHtml(coordinateText)}<br>
          ${quest.Description ? escapeHtml(quest.Description) : "当前接口未提供更多任务描述。"}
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
  const rewards = collectQuestRewards(quest);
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
  const encoded = encodeURIComponent(keyword);
  const columns = encodeURIComponent("ID,Name,Name_en,Name_ja,Icon,JournalGenre.Name,ClassJobLevel0");
  const primaryUrl = `${ENCYCLOPEDIA_API}/search?indexes=Quest&string=${encoded}&language=chs&limit=50&columns=${columns}`;
  let remoteError = null;
  const primary = await fetchJson(primaryUrl, { timeoutMs: SEARCH_REMOTE_TIMEOUT_MS }).catch((error) => {
    remoteError = error;
    debugLog(`[searchQuests:primary-failed] keyword=${keyword} error=${error?.message || error}`);
    return null;
  });
  if (primary && !Array.isArray(primary.Results)) {
    remoteError = new Error("任务数据源返回格式无效");
  }
  const results = Array.isArray(primary?.Results) ? primary.Results.slice(0, SEARCH_RESULT_LIMIT) : [];

  if (results.length > 0) {
    return results;
  }

  const fallbackUrl = `${ENCYCLOPEDIA_API}/search?indexes=Quest&string=${encoded}&language=en&limit=50&columns=${columns}`;
  const fallback = await fetchJson(fallbackUrl, { timeoutMs: SEARCH_REMOTE_TIMEOUT_MS }).catch((error) => {
    remoteError = remoteError || error;
    debugLog(`[searchQuests:fallback-failed] keyword=${keyword} error=${error?.message || error}`);
    return null;
  });
  if (fallback && !Array.isArray(fallback.Results)) {
    remoteError = remoteError || new Error("任务数据源返回格式无效");
  }
  if (Array.isArray(fallback?.Results)) {
    return fallback.Results.slice(0, SEARCH_RESULT_LIMIT);
  }
  if (remoteError) {
    throw new Error(`任务数据源不可用：${remoteError?.message || remoteError}`);
  }
  return [];
}

export function parseQuestSearchIntent(keyword) {
  const text = String(keyword || "").trim();
  const match = text.match(/^(?:任务[:：# ]?|quest[:：# ]?|q[:：# ]?)(.+)$/i);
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
