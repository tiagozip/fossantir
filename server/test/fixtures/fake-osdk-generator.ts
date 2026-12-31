import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

const args = process.argv.slice(2);
const option = (name: string) => args[args.indexOf(`--${name}`) + 1];
const packageName = option("packageName");
const version = option("packageVersion");
const output = join(option("outputDir"), packageName);
if (option("objectTypes") === "fail") {
	console.error("generator refused the data scope");
	process.exit(2);
}
await mkdir(output, { recursive: true });
await writeFile(
	join(output, "package.json"),
	JSON.stringify({ name: packageName, version, main: "index.js" }),
);
await writeFile(
	join(output, "index.js"),
	`module.exports = ${JSON.stringify({ args: args.filter((arg) => !arg.startsWith("ey")) })};\n`,
);
