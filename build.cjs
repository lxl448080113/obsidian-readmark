const { readFileSync, writeFileSync } = require("node:fs");
const { version, minAppVersion } = require("./manifest.json");
if (
  version !== require("./package.json").version ||
  require("./versions.json")[version] !== minAppVersion
)
  throw Error("Version mismatch");
const parts = [
  "anchors",
  "preferences",
  "notes",
  "plugin",
  "settings",
  "touch",
].map((n) => readFileSync("src/" + n + ".js", "utf8").replace(/\r\n/g, "\n"));
writeFileSync("main.js", '"use strict";\n' + parts.join("\n"));
