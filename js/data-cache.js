import { fetchJson, fetchStaticData } from "./net.js";

// Cache public, immutable game data only. A blocked database must not block search.
let opening;
function database() {
  if (!opening) opening = new Promise(resolve => {
    const request = indexedDB.open("ff14-web-game-data", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("assets");
    const timeout = setTimeout(() => resolve(null), 600);
    request.onerror = request.onblocked = () => resolve(null);
    request.onsuccess = () => {
      clearTimeout(timeout);
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
  }).catch(() => null);
  return opening;
}

async function storage(key, value) {
  const db = await database();
  if (!db) return;
  return new Promise((resolve, reject) => {
    const tx = db.transaction("assets", value ? "readwrite" : "readonly");
    const store = tx.objectStore("assets");
    const request = value ? store.put(value, key) : store.get(key);
    const timeout = setTimeout(() => resolve(undefined), 700);
    tx.addEventListener("complete", () => clearTimeout(timeout));
    tx.addEventListener("abort", () => clearTimeout(timeout));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error);
  }).catch(() => undefined);
}

let checking;
function checkVersions() {
  if (!checking) checking = fetchJson("./data/web/manifest.json", { cache: "no-cache", timeoutMs: 4000 })
    .then(data => {
      if (data?.schema !== 2 || !data.versions?.items) throw Error("Invalid manifest");
      return data.versions;
    }).catch(() => null);
  return checking;
}

export const loadDetails = () => readAsset("details", data => Array.isArray(data?.[5114]) && data[5114].length === 4);
export const loadGathering = () => readAsset("gather", data => data?.byItem && data?.metadata);

const requests = new Map();
async function download(name, version, valid) {
  const path = ["catalog", "gather", "quests"].includes(name)
    ? `./data/${name}.min.json` : `./data/web/${name}.json`;
  const url = `${path}?v=${version || "initial"}`;
  const data = await fetchStaticData(url, valid);
  if (!globalThis.__HOST_BRIDGE__) await storage(name, { version: version || "initial", data });
  return data;
}

async function load(name, valid) {
  if (globalThis.__HOST_BRIDGE__) return download(name, "bundled", valid);
  const versions = checkVersions();
  const cached = await storage(name);
  if (cached && valid(cached.data)) {
    // Keep the current page consistent. A validated refresh is used on the next visit.
    versions.then(latest => {
      if (latest?.[name] && latest[name] !== cached.version) {
        return download(name, latest[name], valid);
      }
    }).catch(() => {});
    return cached.data;
  }
  const latest = await Promise.race([
    versions,
    new Promise(resolve => setTimeout(resolve, 350)),
  ]);
  return download(name, latest?.[name], valid);
}

export function readAsset(name, valid) {
  if (!requests.has(name)) requests.set(name, load(name, valid).catch(error => {
    requests.delete(name);
    throw error;
  }));
  return requests.get(name);
}
