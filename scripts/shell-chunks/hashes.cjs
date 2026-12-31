const fs = require("node:fs");
const path = require("node:path");

const source = fs.readFileSync(path.join(__dirname, "..", "..", "server", "lib", "shell-chunks.ts"), "utf8");
const body = source.slice(source.indexOf("{"), source.indexOf("\n};") + 2);
const shellChunkHashes = JSON.parse(body.replace(/,(\s*[}\]])/g, "$1").replace(/^\t(\w[\w-]*):/gm, '\t"$1":'));

module.exports = { shellChunkHashes };
