// Syncs the canonical version from version.json into every file that needs it:
//   - index.html            (build stat pill)
//   - publish_app.bat       (zip artifact name)
//   - desktop csproj        (assembly/file version)
//   - package.json          (npm version field)
// Usage:  node tools/sync-version.js
// Run this after bumping version.json. It rewrites the version strings in place
// so the rest of the release pipeline reads a single source of truth.
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const versionFile = path.join(root, "version.json");
const { version } = JSON.parse(fs.readFileSync(versionFile, "utf8"));
if (!/^\d+\.\d+\.\d+$/.test(version)) {
  console.error(`version.json version "${version}" must be semver x.y.z`);
  process.exit(1);
}
const vTag = `v${version}`;

const edits = [
  {
    file: "index.html",
    // <span class="stat-pill__value">v1.1.3</span>
    pattern: /(<span class="stat-pill__value">)v\d+\.\d+\.\d+(<\/span>)/,
    replace: `$1${vTag}$2`,
    label: "build pill",
  },
  {
    file: "publish_app.bat",
    // FF14MarketDesktop-v1.1.3-user.zip  (appears 3 times)
    pattern: /FF14MarketDesktop-v\d+\.\d+\.\d+-user\.zip/g,
    replace: `FF14MarketDesktop-${vTag}-user.zip`,
    label: "zip name",
  },
  {
    file: "desktop/FF14MarketDesktop/FF14MarketDesktop.csproj",
    // <Version>1.1.3</Version> etc.
    pattern: /(<Version>)\d+\.\d+\.\d+(<\/Version>)/,
    replace: `$1${version}$2`,
    label: "csproj Version",
  },
  {
    file: "desktop/FF14MarketDesktop/FF14MarketDesktop.csproj",
    pattern: /(<AssemblyVersion>)\d+\.\d+\.\d+\.\d+(<\/AssemblyVersion>)/,
    replace: `$1${version}.0$2`,
    label: "csproj AssemblyVersion",
  },
  {
    file: "desktop/FF14MarketDesktop/FF14MarketDesktop.csproj",
    pattern: /(<FileVersion>)\d+\.\d+\.\d+\.\d+(<\/FileVersion>)/,
    replace: `$1${version}.0$2`,
    label: "csproj FileVersion",
  },
  {
    file: "package.json",
    pattern: /("version":\s*")[^"]+(")/,
    replace: `$1${version}$2`,
    label: "package.json version",
  },
];

let changed = 0;
for (const { file, pattern, replace, label } of edits) {
  const target = path.join(root, file);
  if (!fs.existsSync(target)) {
    console.warn(`skip ${file} (missing)`);
    continue;
  }
  const before = fs.readFileSync(target, "utf8");
  if (!pattern.test(before)) {
    console.warn(`no match in ${file} for ${label}`);
    continue;
  }
  pattern.lastIndex = 0; // reset after .test() on /g patterns
  const after = before.replace(pattern, replace);
  if (after === before) {
    console.log(`already ${vTag} in ${file}  (${label})`);
    continue;
  }
  fs.writeFileSync(target, after, "utf8");
  console.log(`updated ${file}  (${label} -> ${vTag})`);
  changed++;
}
console.log(`\nsync-version: ${changed} file(s) synced to ${vTag}`);
