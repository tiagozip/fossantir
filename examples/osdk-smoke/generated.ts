import { writeFile } from "node:fs/promises";
import { join } from "node:path";

const baseUrl = (process.env.FOSSANTIR_URL ?? "http://localhost:5173").replace(/\/+$/, "");
const token = process.env.FOSSANTIR_TOKEN;
if (!token) throw new Error("set FOSSANTIR_TOKEN to a personal access token");
const parentFolder = process.env.FOSSANTIR_PARENT_FOLDER ?? "ri.compass.main.folder.proj-demo";
const packageName = "@fossantir-smoke/sdk";
const appDir = join(import.meta.dir, "app");
const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };

const call = async (method: string, path: string, body?: unknown) => {
	const response = await fetch(`${baseUrl}${path}`, {
		method,
		headers,
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	const payload = await response.json();
	if (!response.ok) throw new Error(`${method} ${path} ${response.status} ${JSON.stringify(payload)}`);
	return payload;
};

const repositoryRid =
	process.env.FOSSANTIR_REPOSITORY ??
	(
		await call("PUT", "/artifacts/api/repositories", {
			name: `osdk smoke ${Date.now()}`,
			parentCompassRid: parentFolder,
		})
	).artifactsRepositoryRid;
console.log("artifacts repository", repositoryRid);

const version = `0.1.${Date.now()}`;
const generated = await call("POST", "/fossantir/api/osdk/sdks/generate", {
	repositoryRid,
	packageName,
	version,
	objectTypes: ["flights", "airports"],
	actionTypes: ["create-flights", "modify-flights"],
	queryTypes: ["sumOrderAmounts"],
});
console.log("generated", generated.packageName, generated.version);

const registry = new URL(generated.registry);
await writeFile(
	join(appDir, ".npmrc"),
	`@fossantir-smoke:registry=${registry.href}\n//${registry.host}${registry.pathname}:_authToken=${token}\n`,
);

const step = async (command: string[]) => {
	console.log(`$ ${command.join(" ")}`);
	const child = Bun.spawn(command, {
		cwd: appDir,
		stdout: "inherit",
		stderr: "inherit",
		env: { ...process.env, FOSSANTIR_URL: baseUrl, FOSSANTIR_TOKEN: token },
	});
	if ((await child.exited) !== 0) throw new Error(`${command[0]} failed`);
};

await step([
	"npm",
	"install",
	"--no-save",
	"--no-audit",
	"--no-fund",
	`${packageName}@${version}`,
	"@osdk/client@^2",
	"typescript@^5",
]);
await step(["npx", "tsc", "-p", "tsconfig.json"]);
await step(["bun", "run", "main.ts"]);
