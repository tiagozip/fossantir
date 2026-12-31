import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";

const { values, positionals } = parseArgs({
	args: Bun.argv.slice(2),
	allowPositionals: true,
	options: {
		app: { type: "string" },
		name: { type: "string" },
		slug: { type: "string" },
		version: { type: "string" },
		url: { type: "string" },
		"no-deploy": { type: "boolean" },
		"create-client": { type: "boolean" },
	},
});

const usage = `usage: bun scripts/apps/deploy.ts <folder> [--app <rid>] [--name <app name>] [--slug <slug>] [--version <v>] [--url http://localhost:5173] [--no-deploy] [--create-client]
needs FOSSANTIR_TOKEN (a personal access token from /workspace/settings/tokens or POST /multipass/api/tokens)`;

const folder = positionals[0];
const token = process.env.FOSSANTIR_TOKEN;
if (!folder || !token) {
	console.error(usage);
	process.exit(2);
}

const base = (values.url ?? process.env.FOSSANTIR_URL ?? "http://localhost:5173").replace(/\/$/, "");
const root = resolve(folder);
if (!statSync(root).isDirectory() || !statSync(join(root, "index.html"), { throwIfNoEntry: false })) {
	console.error(`${root} must be a folder with an index.html`);
	process.exit(2);
}

const call = async (method: string, path: string, body?: BodyInit, type = "application/json") => {
	const res = await fetch(`${base}${path}`, {
		method,
		headers: { authorization: `Bearer ${token}`, ...(body !== undefined && { "content-type": type }) },
		body,
	});
	const text = await res.text();
	if (!res.ok) throw new Error(`${method} ${path} failed with ${res.status}: ${text}`);
	return text ? JSON.parse(text) : {};
};

const walk = (dir: string): string[] =>
	readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		if (entry.name.startsWith(".") || entry.name === "node_modules") return [];
		const full = join(dir, entry.name);
		return entry.isDirectory() ? walk(full) : [full];
	});

const zip = (files: string[]) => {
	const locals: Buffer[] = [];
	const centrals: Buffer[] = [];
	let offset = 0;
	for (const path of files) {
		const name = Buffer.from(relative(root, path).split("\\").join("/"));
		const data = readFileSync(path);
		const crc = Bun.hash.crc32(data);
		const local = Buffer.alloc(30);
		local.writeUInt32LE(0x04034b50, 0);
		local.writeUInt16LE(20, 4);
		local.writeUInt32LE(crc, 14);
		local.writeUInt32LE(data.length, 18);
		local.writeUInt32LE(data.length, 22);
		local.writeUInt16LE(name.length, 26);
		const central = Buffer.alloc(46);
		central.writeUInt32LE(0x02014b50, 0);
		central.writeUInt16LE(20, 4);
		central.writeUInt16LE(20, 6);
		central.writeUInt32LE(crc, 16);
		central.writeUInt32LE(data.length, 20);
		central.writeUInt32LE(data.length, 24);
		central.writeUInt16LE(name.length, 28);
		central.writeUInt32LE(offset, 42);
		locals.push(local, name, data);
		centrals.push(central, name);
		offset += local.length + name.length + data.length;
	}
	const directory = Buffer.concat(centrals);
	const end = Buffer.alloc(22);
	end.writeUInt32LE(0x06054b50, 0);
	end.writeUInt16LE(files.length, 8);
	end.writeUInt16LE(files.length, 10);
	end.writeUInt32LE(directory.length, 12);
	end.writeUInt32LE(offset, 16);
	return Buffer.concat([...locals, directory, end]);
};

const findOrCreateApp = async () => {
	if (values.app) return values.app;
	const name = values.name ?? root.split("/").pop() ?? "app";
	const listed = await call("GET", "/third-party-application-service/api/applications");
	const existing = (listed.values ?? []).find((app: { name?: string }) => app.name === name);
	if (existing) return existing.rid as string;
	const created = await call(
		"POST",
		"/third-party-application-service/api/applications",
		JSON.stringify({ name, description: `hosted website deployed from ${relative(process.cwd(), root) || "."}` }),
	);
	console.log(`created application ${created.rid}`);
	return created.rid as string;
};

const rid = await findOrCreateApp();
const version = values.version ?? new Date().toISOString().replace(/[-:]/g, "").replace(/\..*/, "").replace("T", ".");
const files = walk(root);
const query = new URLSearchParams({ version, ...(values.slug && { slug: values.slug }) });
await call("POST", `/api/v2/thirdPartyApplications/${rid}/website/versions/upload?${query}`, zip(files), "application/octet-stream");
console.log(`uploaded version ${version} with ${files.length} files`);

const site = values["no-deploy"]
	? await call("GET", `/api/v2/thirdPartyApplications/${rid}/website`)
	: await call("POST", `/api/v2/thirdPartyApplications/${rid}/website/deploy`, JSON.stringify({ version }));
if (!values["no-deploy"]) console.log(`deployed version ${site.deployedVersion}`);
console.log(`application ${rid}`);
console.log(`url ${base}${site.subdomains?.[0] ?? ""}`);

if (values["create-client"]) {
	const client = await call(
		"POST",
		`/third-party-application-service/api/applications/${rid}/clients`,
		JSON.stringify({ name: `${values.name ?? "app"} server client`, grantTypes: ["CLIENT_CREDENTIALS"] }),
	);
	console.log(`client_id ${client.clientId}`);
	console.log(`client_secret ${client.clientSecret}`);
}
