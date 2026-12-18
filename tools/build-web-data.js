// Derive the browser assets from the same two authoritative client exports.
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const dir = path.join(__dirname, "../data");
const source = name => JSON.parse(fs.readFileSync(path.join(dir, name + ".json"), "utf8"));
const items = source("item_mapping.min").Entries;

const versions = {};
const output = path.join(dir, "web");
fs.mkdirSync(output, { recursive: true });
function emit(name, data) {
  const text = JSON.stringify(data);
  versions[name] = createHash("sha256").update(text).digest("hex").slice(0, 16);
  fs.writeFileSync(path.join(output, name + ".json"), text);
}

// Chinese search and English search can be loaded independently.
const aliases = source("item_aliases").aliases;
const normalize = require("../search-ranking.js").normalizeSearchKey;
const compact = i => [i.ItemId, i.ZhName, Number(i.IconPath.slice(7, 13))];
emit("items", { names: items.map(compact), aliases });
// A small first-character lookup lets a cold browser search while the full index loads.
const prefixes = Array.from({ length: 32 }, () => []);
for (const i of items) {
  prefixes[normalize(i.ZhName).charCodeAt(0) % prefixes.length].push(compact(i));
}
// Include only direct recipes for the first search, until the complete catalog arrives.
const catalog = source("catalog.min");
prefixes.forEach((names, i) => {
  const ids = new Set(names.map(row => row[0]));
  const recipes = catalog.recipes.filter(row => ids.has(row[1]));
  const labels = {};
  for (const row of recipes) {
    labels[row[1]] = catalog.names[row[1]];
    for (let n = 0; n < row[5].length; n += 2) {
      const id = row[5][n];
      labels[id] = catalog.names[id];
    }
  }
  emit("prefix-" + i, { names, aliases, recipes, labels });
});
emit("details", Object.fromEntries(items.map(i => [i.ItemId, [i.EnName, i.IconPath, i.ZhDescription, i.ZhName]])));
// Reuse the original exports. The hosting server can gzip each table independently.
for (const name of ["catalog", "quests", "gather"]) {
  versions[name] = createHash("sha256").update(fs.readFileSync(path.join(dir, name + ".min.json"))).digest("hex").slice(0, 16);
}
fs.writeFileSync(path.join(output, "manifest.json"), JSON.stringify({ schema: 2, versions }));
console.log("Local encyclopedia:", items.length, "items");
