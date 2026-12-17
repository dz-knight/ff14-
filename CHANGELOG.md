# Changelog

## v1.1.5 - 2026-12-17

- 修正销售排行漏项。每批最多查询 100 个物品，缺项自动补查一次。仍有缺项时显示数量，不缓存残缺结果。
- 区分市场读取失败和暂无上架。价格表及最低价显示上传距今多久，达到 24 小时标注“可能过期”。利润估算会提醒旧报价或时间未知的报价。
- 新增本地配方、用途及普通商店索引。即使 CafeMaker 不可用，也能查阅 13,892 条配方，查看材料、产出和已定位的商店，并联网计算利润。
- 补齐 51 个可交易物品，双语映射共 17,374 条。修正部分繁中服招募混入国服的问题。
- 修复响应正文读取超时失效。物品数据工具升级至 Lumina 8.0.1。
- 桌面端更新 WebView2 SDK 至 1.0.4402.50。

## v1.1.4 - 2026-09-18

Maintenance & refactor release — no user-facing feature changes.

- **ES-module split**: the 4,171-line `app.js` was broken into 14 focused modules under `js/` (state, utils, net, debug-log, theme, search-history, item-mapping, wiki, market, npc-shops, quest, sales-ranking, recipe-profit, search). `app.js` is now a ~180-line entry point; `index.html` loads it as `type="module"`. All module wiring is acyclic.
- **CN-name aliases moved to data**: hardcoded `KNOWN_ITEM_ALIASES` entries moved into `data/item_aliases.json`, loaded at runtime via `registerItemAliases`. A naming/whitespace discrepancy is now a data edit, not a code release.
- **Version single-sourcing**: added `version.json` + `tools/sync-version.js`; bumping one file syncs the version into `index.html`, `publish_app.bat`, the csproj, and `package.json`.
- **`npm test`**: added `package.json` with a `test` script that runs all six node regression suites; regression/vm tests were updated to read the split modules.
- **`update_mapping.bat`**: one-command regeneration of `data/item_mapping.min.json` after a CN game update.
- **Server allowlists**: `LocalStaticServer` and `tools/serve-static-utf8.js` now serve any `js/*.js` module plus `data/item_aliases.json`.
- **Moved-path fix**: `tools/ItemMappingBuilder` resolves its output to the repo `data/` folder instead of a hardcoded absolute path, so it survives directory moves.
- **Desktop packaging**: csproj now copies `js/**` into `wwwroot` so the published build includes the split modules.
- Local-only folders (`promo/`, `project-control/`, `online-hightea.html`, `.deepseek-harness/`, `node_modules/`) are git-ignored.

## v1.1.3

- Preserve unknown HQ capability for all local-mapping and fallback items instead of treating missing metadata as NQ-only.
- Keep HQ/NQ filters available for unknown metadata or observed HQ listings; retain fast market loading without extra encyclopedia requests.
- Distinguish equal-price HQ/NQ listings without listing IDs, and label the quality controls explicitly.
- Add `node tools/test-market-quality.js` covering all local mapping entries, metadata states, rendering, switching, empty HQ results, and deduplication.

## v1.1.2 - 2026-09-10

- Changed CN party-finder filtering to trust the upstream datacenter field instead of maintaining a world ID allowlist.
- Synchronized the web and desktop party-finder implementation and regression fixtures.
- Normalized browser network failures into a retryable user-facing message.


## v1.1.1 - 2026-08-23

- Added a local alias for `第四期重建用的特供硅砂（检）` -> item ID `31999`; the generated client mapping uses the alternate spelling `硅沙`
- Normalized whitespace around Chinese and ASCII parentheses before Wiki search and desktop Wiki resolver navigation
- Fast local aliases no longer wait for CafeMaker, and the market panel distinguishes pending Universalis data from an empty market
- Item Wiki buttons now open normalized Wiki search URLs instead of fragile direct article titles
- Item ID `31999` also uses the canonical local “硅砂” name when opened directly
- Added regression coverage for the translation alias, whitespace-insensitive item identity, and Wiki query formatting

## v1.1.0 - 2026-08-19

- Changed party-finder loading to render the first API page immediately and append later pages in the background
- Preserved the last successful listing snapshot on refresh failures and restored the current page, scroll position, and focused listing or pagination control
- Added response bounds so malformed pagination cannot trigger unbounded background requests
- Added default network timeouts, stale-search completion guards, retryable failed caches, and degraded startup when Universalis metadata is unavailable
- Hardened the desktop loopback server against path traversal, wildcard CORS, unsupported methods, oversized request bodies, unbounded concurrency, and unlimited log growth
- Added bounded Wiki/WebView2 navigation, resolver cancellation, semaphore recovery, a dedicated hidden resolver view, and persistent WebView storage
- Hardened the local preview server and added deterministic JavaScript and .NET regression tests for the repaired failure modes
- Changed the publish script to stage and validate new artifacts before replacing existing output, with automatic rollback on replacement failure
- Fixed an item-detail `ReferenceError` caused by out-of-scope Universalis metadata variables and removed three duplicate market helper implementations
- Accepted both `data` and `listings` party-finder payloads, including valid empty pagination, while rejecting mismatched response pages
- Prevented stale sales-ranking requests from replacing a newly selected scope and stopped caching empty or wholly failed ranking responses
- Kept the Wiki fallback reachable when CafeMaker fails and restricted resolver navigation, redirects, Wiki results, and Universalis results to trusted HTTPS hosts
- Changed Node and .NET icon proxy downloads to stop reading at 5 MB instead of buffering an oversized response first
- Fixed XIVAPI v2 icon URLs being normalized to an empty source and prevented empty icons from requesting the current page as an image
- Restricted desktop static serving to packaged public assets and made item-mapping generation use 32-bit icon IDs plus atomic output replacement

- Added real-time CN party finder browsing with search, data-center and category filters, pagination, refresh, and listing details
- Corrected the Variant & Criterion filter contract to `V&C Dungeon Finder` and mapped source aliases such as `AdventuringForays`
- Added request cancellation and generation guards so stale searches and filters cannot replace newer results
- Added batched page loading, listing ID deduplication, partial-failure warnings, and friendly fallbacks for unknown enum values
- Scoped the required project contact User-Agent to the party finder host in the desktop WebView2 client
- Added deterministic tests for category contracts, aliases, detail mappings, pagination failures, deduplication, and request races

## v1.0.9 - 2026-08-13

- Added fast local-first fuzzy suggestions for Chinese and English item names, including `秘银` -> `秘银矿`
- Stopped fuzzy, quest-name, and duplicate-name searches from auto-opening a result; users now choose an entry with its entity ID visible
- Isolated item and quest failures with independent fallbacks and capped CafeMaker search requests at four seconds
- Prevented stale search and detail requests from replacing newer input or selections
- Added deterministic search-ranking tests against the real bilingual item mapping

## v1.0.8 - 2026-06-09

- Fixed newly added item icons by using the XIVAPI v2 asset endpoint when the legacy icon mirrors have not synced the image yet
- Added the same XIVAPI v2 fallback to the desktop and local static icon proxy
- Bumped the frontend script cache version so clients load the icon fallback fix

## v1.0.7 - 2026-06-09

- Updated the built-in bilingual item mapping with 45 newly tradable CN items from the latest local CN client data and XIVAPI
- Added missing search coverage for Auxesia and Cosmic Exploration items, including `奥克塞西亚能源包` / `Auxesia Drone Module`
- Bumped the item mapping cache version so desktop and web clients refresh the updated data file

## v1.0.6 - 2026-05-29

- Added current-scope sales rankings for CN region, data center, and world scopes with top-30 price and quantity views
- Added click-triggered recipe cost and profit calculation with material prices, total cost, current lowest sale price, tax, net profit, and profit rate
- Optimized ranking loading with batched concurrent Universalis aggregated requests and short preview caching while still refreshing on click
- Fixed web ranking item names and icons by hydrating local mapping data and adding a local icon proxy/cache fallback

## v1.0.5 - 2026-05-25

- Added CN data-center filters for market prices: `陆行鸟`, `莫古力`, `猫小胖`, and `豆豆柴`
- Added NPC shop source cards with vendor price, NPC name, map, and precise `X/Y` coordinates when available
- Resolved shop NPCs from `GilShopItem` links through XIVAPI and supplemented missing NPC coordinates through Garland Tools search data
- Hid unresolved or coordinate-less shop records from the NPC source list to avoid showing misleading `待确认 NPC` entries
- Bumped frontend cache version to force clients onto the updated script

## v1.0.4 - 2026-05-22

- Cleaned up duplicated frontend bootstrap, search rendering, and legacy override paths
- Kept the search pipeline on the local bilingual mapping table plus Wiki fallback
- Added theme color controls via color picker and `RGB` input
- Added desktop opacity adjustment from `10%` to `100%`
- Fixed the search suggestion panel overlapping the search box
- Fixed related item navigation so mapped item detail pages keep the Chinese display name instead of reverting to English

## v1.0.2 - 2026-05-12

- Added `全部 / HQ / 非 HQ` market quality filters to the item price view
- Split market summary and world price table statistics by selected quality mode
- Fixed the desktop world price table sorting so `HQ / 非 HQ` mode now orders rows by the selected quality's lowest price
- Normalized Chinese variant numerals in item search, so queries like `神眼魔晶石三型` correctly match names such as `神眼魔晶石叁型`
- Cleaned up desktop build warnings; current `Release` build completes with `0 warnings / 0 errors`

## v1.0.1 - 2026-05-08

- Added built-in bilingual tradable item mapping generated from local CN client data and XIVAPI English data
- Integrated `data/item_mapping.min.json` into the desktop app package
- Switched search priority to `中文 -> 映射表 -> ItemID / 英文名 -> Universalis`
- Fixed missing entries caused by batched XIVAPI row fetches by adding single-row retry fallback
- Fixed item detail descriptions to prefer Chinese descriptions from the local mapping table
- Fixed some mapped items reverting to English names after opening detail pages
- Removed temporary GarlandTools scratch files from the repo

## v1.0.0 - 2026-05-07

- Initial public desktop release
- Added CN market board price query and item detail view
- Added CN Wiki browsing integration
- Added Windows desktop packaging based on WinForms + WebView2
