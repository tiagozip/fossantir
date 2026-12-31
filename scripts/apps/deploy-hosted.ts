import { readdirSync, readFileSync, statSync } from "fs";
import { join, relative, resolve } from "path";
import { capToken } from "../cap-token.cjs";

const [dir, nameArg] = process.argv.slice(2);
if (!dir) {
	console.error("usage: bun scripts/apps/deploy-hosted.ts <app folder> [name]");
	process.exit(1);
}
const root = resolve(dir);
const name = nameArg ?? root.split("/").pop() ?? "";
const origin = process.env.FOSSANTIR_URL ?? "http://localhost:5173";

const walk = (folder: string): string[] =>
	readdirSync(folder).flatMap((entry) => {
		const full = join(folder, entry);
		return statSync(full).isDirectory() ? walk(full) : [full];
	});

const token = async () => {
	if (process.env.FOSSANTIR_TOKEN) return process.env.FOSSANTIR_TOKEN;
	const username = process.env.FOSSANTIR_USERNAME;
	const password = process.env.FOSSANTIR_PASSWORD;
	if (!username || !password) {
		console.error("set FOSSANTIR_TOKEN, or FOSSANTIR_USERNAME and FOSSANTIR_PASSWORD");
		process.exit(1);
	}
	const response = await fetch(`${origin}/login/password`, {
		method: "POST",
		headers: { "content-type": "application/json", origin },
		body: JSON.stringify({ capToken: await capToken(origin), username, password }),
	});
	const jwt = response.headers
		.getSetCookie()
		.map((cookie) => cookie.split(";")[0])
		.find((cookie) => cookie.startsWith("PALANTIR_TOKEN="))
		?.slice("PALANTIR_TOKEN=".length);
	if (!jwt) {
		console.error(`login failed with ${response.status}`);
		process.exit(1);
	}
	return jwt;
};

const files = walk(root).map((full) => ({
	path: relative(root, full),
	contentBase64: readFileSync(full).toString("base64"),
}));
const response = await fetch(`${origin}/fossantir/apps/api/${name}`, {
	method: "PUT",
	headers: {
		"content-type": "application/json",
		authorization: `Bearer ${await token()}`,
	},
	body: JSON.stringify({ files }),
});
const result = await response.json();
if (!response.ok) {
	console.error(JSON.stringify(result));
	process.exit(1);
}
console.log(`deployed ${result.files.length} files to ${origin}${result.url}`);
