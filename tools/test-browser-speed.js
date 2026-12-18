const http=require("node:http");
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || "playwright");
const assert=require("node:assert/strict");
const {gzipSync}=require("node:zlib");
const fs=require("node:fs");
const {handleRequest}=require("./serve-static-utf8");
const {once}=require("node:events");

async function test() {
  const hits=[];
  let outage=false, changed=false;
  const server=http.createServer((req,res)=>{
    const path=new URL(req.url,"http://localhost").pathname;
    if (!/^\/data\/(?:web\/[a-z0-9-]+|(?:quests|catalog|gather)\.min)\.json$/.test(path)) return handleRequest(req,res);
    hits.push(path);
    if(outage) return res.writeHead(503).end();
    let data=fs.readFileSync(require("node:path").join(__dirname,"..",path));
    if(changed && path.endsWith("manifest.json")){
      const manifest=JSON.parse(data);
      manifest.versions.items="test-update";
      data=Buffer.from(JSON.stringify(manifest));
    }
    const body=gzipSync(data);
    setTimeout(()=>res.writeHead(200,{"Content-Type":"application/json","Content-Encoding":"gzip","Cache-Control":"no-store"}).end(body),
      80+body.length/32);
  });
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  const browser=await chromium.launch({channel:"chrome"});
  try {
    const page=await browser.newPage();
    const errors=[];
    page.on("pageerror",err=>errors.push(err.message));
    const base="http://127.0.0.1:"+server.address().port+"/";
    let priceMode="stall";
    await page.route("**/*",async route=>{
      const url=route.request().url();
      if(url.includes("cafemaker")) errors.push("unwanted CafeMaker request");
      if(url.includes("/__icon")||url.includes("fonts.")||url.includes("cafemaker"))return route.abort();
      if(url.startsWith(base))return route.continue();
      if(url.includes("universalis.app")){
        if(priceMode==="stall")return;
        if(url.endsWith("/worlds"))return route.fulfill({json:[{id:1166,name:"测试服"}]});
        if(url.endsWith("/data-centers"))return route.fulfill({json:[{name:"陆行鸟",region:"中国",worlds:[1166]}]});
        if(priceMode==="fail")return route.fulfill({status:503});
        const key=new URL(url);
        assert.equal(key.searchParams.get("entries"),"0");
        if(key.pathname.endsWith("/36060"))await new Promise(resolve=>setTimeout(resolve,350));
        const price=key.pathname.endsWith("/36060")?333:777;
        return route.fulfill({json:{listings:[{worldID:1166,listingID:"l",quantity:1,pricePerUnit:price,hq:false}],worldUploadTimes:{1166:Date.now()}}});
      }
      return route.abort();
    });
    async function visit(label) {
      hits.length=0;
      const start=Date.now();
      await page.goto(base+"?q=高山茶",{waitUntil:"domcontentloaded"});
      await page.locator("#item-overview h3").filter({hasText:"高山茶"}).waitFor({timeout:3000});
      const nameMs=Date.now()-start;
      await page.locator('[data-profit-recipe-id="5275"]').waitFor({timeout:label==="cold"?4000:2500});
      console.log(label,{nameMs,recipeMs:Date.now()-start,files:hits.slice()});
      assert.match(await page.locator("#price-table-body").innerText(),/正在读取/);
    }
    const first = Date.now();
    await page.goto(base + "?q=高山", { waitUntil: "domcontentloaded" });
    await page.locator(".result-item__name").filter({hasText:"高山茶"}).first().waitFor({timeout:3000});
    console.log("cold prefix", Date.now() - first, "ms");
    assert.ok(await page.locator(".result-item__name").count() >= 26);

    await page.goto("about:blank");
    await page.context().newCDPSession(page).then(session =>
      session.send("Storage.clearDataForOrigin", { origin: base, storageTypes: "indexeddb" }));
    await visit("cold");
    // The exact result arrives first. Wait for the independent full index write before reload.
    const count = await page.evaluate(async () => {
      const { state } = await import("./js/state.js");
      await state.mappingRequest;
      return state.itemMappingEntries.length;
    });
    assert.equal(count, require("../data/item_mapping.min.json").Entries.length);
    await page.locator("#item-overview").getByText(/Tsai tou Vounou/).first().waitFor({timeout:24000});
    await page.evaluate(async () => {
      await Promise.all([(await import("./js/catalog.js")).loadCatalog(), (await import("./js/quest.js")).loadQuests()]);
    });
    console.log("cold tables", hits);
    await visit("warm");
    assert.deepEqual(hits,["/data/web/manifest.json"]);
    outage=true;
    await visit("offline data");
    assert.deepEqual(hits,["/data/web/manifest.json"]);
    outage=false;
    changed=true;
    const updated = page.waitForResponse(r=>r.url().includes("items.json?v=test-update"),{timeout:10000});
    await visit("version changed");
    await updated;
    assert.deepEqual(hits,["/data/web/manifest.json","/data/web/items.json"]);
    await page.evaluate(async () => { await (await import("./js/state.js")).state.mappingRequest; });
    await page.locator("#item-search").fill("高山");
    await page.locator("#item-search").press("Enter");
    await page.locator(".result-item__name").filter({hasText:"高山茶"}).first().waitFor({timeout:2000});
    assert.ok(await page.locator(".result-item__name").count() >= 26);
    const direct = Date.now();
    await page.goto(base + "?type=item&id=36060", {waitUntil:"domcontentloaded"});
    await page.locator('[data-profit-recipe-id="5275"]').waitFor({timeout:2000});
    assert.match(await page.locator("#item-overview").innerText(), /高山茶/);
    console.log("cached direct ID", Date.now()-direct, "ms");
    const search = async keyword => {
      const field=page.locator("#item-search");
      await field.fill(keyword);
      await field.press("Enter");
    };
    hits.length=0;
    for (const [name,selector,target] of [
      ["高山萝卜沙拉","#craft-panel","计算利润"],
      ["高山萝卜","#obtain-panel","乔西"],
      ["秘银矿","#obtain-panel","南萨纳兰"],
      ["任务:66358","#item-overview","虫肉很美味"],
      ["高山茶","#craft-panel","高山茶"]
    ]) {
      const start=Date.now();
      await search(name);
      await page.locator(selector).getByText(target,{exact:false}).first().waitFor({timeout:2000});
      console.log(name,Date.now()-start,"ms");
    }
    assert.deepEqual(hits,[]);
    priceMode="live";
    await page.goto(base+"?q=高山茶",{waitUntil:"domcontentloaded"});
    await page.locator("#market-overview").getByText("333 Gil").first().waitFor({timeout:3000});
    priceMode="fail";
    await page.reload({waitUntil:"domcontentloaded"});
    await page.locator("#market-overview").getByText(/刷新失败/).waitFor({timeout:3000});
    assert.match(await page.locator("#market-overview").innerText(),/333 Gil/);
    priceMode="live";
    const delayed = page.waitForRequest(r => r.url().includes("/36060?entries="));
    await page.reload({waitUntil:"domcontentloaded"});
    await delayed;
    await search("高山萝卜");
    await page.locator("#market-overview").getByText("777 Gil").first().waitFor({timeout:3000});
    await page.waitForFunction(()=>document.querySelector("#item-overview").innerText.includes("高山萝卜"));
    // Let the earlier 350ms request settle before checking the active item.
    await page.evaluate(async () => {
      const { state } = await import("./js/state.js");
      await state.caches.market.get(36060)?.promise;
    });
    assert.doesNotMatch(await page.locator("#market-overview").innerText(),/333 Gil/);
    assert.deepEqual(errors,[]);
    console.log("cached switching, stale preview, and price isolation passed");
  } finally {
    await browser.close();
    server.close();
  }
}
test().catch(err=>{console.error(err);process.exitCode=1});
