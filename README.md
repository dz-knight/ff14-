# FF14 物价百科 v1.1.5

面向《最终幻想 XIV》国服玩家的桌面查价工具。

当前核心查询链路：
`中文搜索 -> 内置双语映射表 -> ItemID / 英文名 -> Universalis 国服价格`

## v1.1.5 本地百科

中文物品、制作、用途、普通商店、采矿与园艺地点、任务和奖励均来自国服静态资料。支持输入任务名称、`任务:66358` 或 `任务:虫肉很美味`。后续任务按前置关系反查，最多显示 32 条。未收录的物品 ID 仍会尝试 XIVAPI。任务剧情、钓鱼和完整攻略请查 Wiki。

网页版首次访问后台加载完整资料表，搜索开始后可以先看中文索引和部分直接配方。浏览器将资料按表缓存到 IndexedDB，后续根据版本清单按表更新，下次打开使用新资料。桌面版随包提供这些数据。交易价格单独查询 Universalis，最近 40 个物品在 24 小时内可预览上次成功查询，标注刷新状态。利润计算不使用过期预览。

运行 `update_mapping.bat` 可重新生成客户端资料与索引。只修改已有数据或别名后运行 `npm run data:web`。验证使用 `npm test` 和 `node tools/test-browser-speed.js`（Chrome、Playwright，可设置 PLAYWRIGHT_MODULE）。限速测试模拟每个静态数据响应延迟，不代表公网实际速度。

## v1.1.5 · 2026-12-17

- 修正销售排行漏项。每批最多查询 100 个物品，缺项自动补查一次。仍有缺项时显示数量，不缓存残缺结果。
- 区分市场读取失败和暂无上架。价格表及最低价显示上传距今多久，达到 24 小时标注“可能过期”。利润估算会提醒旧报价或时间未知的报价。
- 新增本地配方、用途及普通商店索引。即使 CafeMaker 不可用，也能查阅 13,892 条配方，查看材料、产出和已定位的商店，并联网计算利润。
- 补齐 51 个可交易物品，双语映射共 17,374 条。修正部分繁中服招募混入国服的问题。
- 修复响应正文读取超时失效。物品数据工具升级至 Lumina 8.0.1。
- 桌面端更新 WebView2 SDK 至 1.0.4402.50。

价格来自 Universalis 玩家上传的快照。24 小时是本工具的提醒阈值。普通商店仅显示已匹配的坐标。国服客户端更新后运行 `update_mapping.bat` 一并生成映射与 `data/catalog.min.json`。运行回归测试建议使用 Node.js 24。

## 主要功能

- 国服市场板价格查询
- 物品详情、配方、用途、获取方式查看
- 国服 Wiki 词条直达
- 国服实时招募查询与详情
- 中文 / 英文双语物品映射
- `全部 / HQ / 非 HQ` 价格查看
  - 商品详情的「市场总览」顶部可切换品质，最低价、上架数和库存量随之切换。
  - 物品品质信息缺失时仍保留筛选，不把“未知”误判为“没有 HQ”；所选品质没有记录时显示“暂无上架”。
- 按国服大区筛选市场价格
- 当前区服销售排行
- 配方成本与利润计算
- NPC 商店售价与精确坐标展示
- 主题颜色调节
- 桌面端窗口透明度调节


2026-09-10

- 招募国服识别改为直接信任接口返回的 datacenter，删除会随世界服调整而失效的世界 ID 白名单。
- 网页版与桌面版同步同一套招募筛选、网络错误提示和回归测试。


2026-08-23

- 新增“查招募”入口，实时读取国服招募列表，支持中文搜索、大区与分类筛选、分页、刷新和详情查看
- 招募详情补齐目的、条件、战利品规则、类型、职业槽位和剩余时间等中文显示
- 修正特殊迷宫分类参数为 `V&C Dungeon Finder`，并兼容 `FieldOperations` / `AdventuringForays` 等返回别名
- 分页请求按批次并发读取并按招募 ID 去重；部分页面失败时会明确提示，不会把残缺数据显示为完整结果
- 快速连续切换搜索或筛选条件时会取消旧请求，避免旧结果覆盖当前选择
- 招募第一页返回后立即显示，其余页后台补充；刷新失败保留上次结果，并恢复当前页码、滚动位置和键盘焦点
- 限制异常分页数量，避免错误或恶意响应触发无限后台请求
- 中文 Wiki 兜底解析增加浏览器、WebView 导航和桌面服务三层超时，单次故障不会再锁死后续搜索
- 桌面本地服务器限制路径、方法、请求体、并发和日志大小，并移除不必要的跨域授权
- 后台解析改用独立隐藏 WebView，不再改变用户正在浏览的 Wiki 页面；主题和搜索历史也不再在启动时被清空
- 桌面 WebView2 仅对招募源站增加项目联系 User-Agent，市场和百科请求保持原有行为
- 修复物品详情加载时引用失效变量的问题，并清理会覆盖 HQ / 非 HQ 逻辑的重复市场函数
- 招募接口同时兼容 `data` / `listings` 返回字段和空分页；销售排行、自动刷新与快速切换区服均有竞态和失败保留测试
- CafeMaker 失败时桌面版仍会尝试 Wiki 兜底；解析器跳转、Wiki 结果和 Universalis 结果只接受预期 HTTPS 主机
- 图标代理按流限制为 5 MB，本地服务器只提供打包所需公开资源，发布脚本成功构建和压缩后才替换旧产物
- 修正“第四期重建用的特供硅砂（检）”与本地映射中的“硅沙”翻译差异，统一解析到 Universalis 物品 ID `31999`
- Wiki 搜索和桌面 Wiki 解析会自动整理括号前后的空格，兼容 `特供硅砂（检）` 与 `特供硅砂 （检）` 等输入
- 本地别名物品优先使用映射与 XIVAPI 信息，不再等待失效的 CafeMaker；市场板加载期间会明确显示“读取中”，避免误判为无价格
- 物品卡片的国服 Wiki 入口改用规范化搜索 URL，避免括号空格差异造成直接文章地址失效
- 对直接打开物品 ID 的场景也优先使用该物品的本地规范名称，避免旧译名“硅沙”污染 Wiki 查询

2026-08-13

- 中文和英文物品联想改为优先读取本地双语映射表，输入 `秘银` 即可快速看到 `秘银矿` 等相关候选
- 模糊搜索和同名条目不再自动跳转，候选列表显示物品或任务 ID，由用户确认后打开详情
- 物品与任务搜索分别容错，CafeMaker 故障时本地物品候选仍可用，远程请求 4 秒超时后静默降级
- 修复连续输入或快速选择时旧请求覆盖新结果的问题，并使用 `?q=关键词` 保留待选择状态
- 市场价格仍由 Universalis 提供；CafeMaker 仅用于远程百科详情和任务数据补充

2026-06-09

- 刷新内置双语物品映射表，补齐 45 个当前可交易但旧映射表缺失的物品
- 补齐 `奥克塞西亚能源包` / `Auxesia Drone Module`，支持中文和英文直接搜索
- 补齐奥克塞西亚、宇宙探索、塔可饼委托、坐骑/宠物/乐谱/装备箱等新增可交易物品
- 修复新增物品图标不显示的问题，旧图标镜像未同步时自动使用 XIVAPI v2 asset 兜底
- 更新前端脚本和映射表缓存版本，减少客户端继续加载旧数据的情况

2026-05-29

- 新增当前范围销售排行，支持中国全区、大区、世界服查看价格排行与销量排行
- 新增配方成本与利润计算，点击“计算利润”后再读取材料价格，显示成本总价、当前售卖最低价、税后利润和利润率
- 优化排行加载速度，改用批量并发读取 Universalis 聚合数据，并保留短时预览缓存
- 修复网页版排行物品名和图标显示异常，图标优先走本地代理缓存，外链失败时自动回退

2026-05-25

- 新增国服大区筛选，可直接查看陆行鸟、莫古力、猫小胖、豆豆柴各大区价格
- NPC 商店来源显示售价、NPC 名称和地图位置
- 能确认坐标的 NPC 商店位置精确到 `X:多少 Y:多少`
- 无法确认 NPC 或坐标的商店记录不再作为 NPC 来源卡片展示，避免出现“待确认 NPC”
- 同步更新网页端与桌面端缓存版本，减少浏览器继续使用旧脚本的情况

2026-05-22

- 对前端源码做了一轮自检和清理，移除重复的搜索结果渲染与启动逻辑
- 收敛当前生效的市场总览、价格表与 Wiki 兜底逻辑，减少旧代码覆盖新逻辑的风险
- 搜索链路保持不变，继续使用双语映射表与 Wiki 兜底解析
- 修复关联物品点击后详情页偶发回退英文名的问题，映射命中后统一优先显示中文名
- 修复搜索联想结果层遮挡搜索栏的问题，联想面板改为紧贴输入区域展开
- 主题调色改成支持颜色盘和 `RGB` 颜色代码输入
- 桌面端透明度从固定档位改成 `10%` 到 `100%` 自由滑杆调节
- 同步整理桌面端与网页端前端实现，减少两端分叉

## 启动方式

源码运行：

```bat
start_app.bat
```

发布打包：

```bat
publish_app.bat
```

已打包版本可从 [GitHub Releases](https://github.com/dz-knight/ff14-/releases) 下载。

## 本地验证

一条命令跑全部前端回归（7 个 Node 测试套件）：

```powershell
npm test
```

桌面端专项：

```powershell
npm run test:desktop   # dotnet 桌面壳测试
npm run build          # dotnet build Release
```

或直接逐条：

```powershell
node --check app.js
node tools/test-app-regressions.js
node tools/test-static-server.js
node tools/test-party-finder.js
node tools/test-search-ranking.js
node tools/test-market-calculations.js
node tools/test-market-quality.js
dotnet run --project tools/FF14MarketDesktop.Tests/FF14MarketDesktop.Tests.csproj -c Release
dotnet build desktop/FF14MarketDesktop/FF14MarketDesktop.csproj -c Release
```

## 版本发布

版本号集中在 `version.json`，改完一条命令同步到 `index.html` / `publish_app.bat` / `csproj` / `package.json`：

```powershell
node tools/sync-version.js
```

国服版本更新后重新生成双语映射表（自动定位本仓库 `data/` 目录，无需再改代码）：

```bat
update_mapping.bat [sqpack路径]
```

## 项目结构

```text
ff14/
  desktop/FF14MarketDesktop/   # WinForms + WebView2 桌面壳
  data/item_mapping.min.json   # 双语物品映射（ItemMappingBuilder 生成）
  data/item_aliases.json       # 国服译名差异别名表（运行时加载）
  js/                          # ES 模块（自 app.js 拆出）
    state.js  utils.js  net.js  debug-log.js  theme.js
    search-history.js  item-mapping.js  wiki.js  market.js
    npc-shops.js  quest.js  sales-ranking.js  recipe-profit.js  search.js
  tools/ItemMappingBuilder/    # 双语映射表生成工具
  index.html                   # 前端入口（type="module" 加载 app.js）
  app.js                       # 入口模块（事件绑定 + 启动引导）
  search-ranking.js            # 本地模糊搜索排序（独立 UMD）
  party-finder.js              # 国服招募查询逻辑（独立 UMD）
  party-finder.css             # 招募列表与详情样式
  styles.css                   # 前端样式
  version.json                 # 单一版本号来源
  update_mapping.bat           # 一键重生成映射表
```

## 说明

- 价格查询主链已经切换到本地双语映射表，不再依赖 Wiki 页面临时抓取英文名
- 物品详情仍保留国服 Wiki 入口，便于继续查看百科内容
- 更详细的本次上传说明见 [RELEASE_NOTES.md](./RELEASE_NOTES.md)
