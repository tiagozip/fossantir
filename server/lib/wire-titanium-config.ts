import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { kvGet, kvSet } from "../db";
import { json, type Ctx } from "../router";
import { currentUser } from "./current-user";

type Value = Record<string, unknown>;
type Metadata = { applicationMetadata: Value[] };
type Commands = { config: Value[] };
const base = "/ai-fde/api/v1/config/";
const captured = <T>(path: string, fallback: T): T => {
	const file = join(import.meta.dir, "..", "captured", "workspace", "api", path);
	return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : fallback;
};
const defaults = () => ({
	metadata: captured<Metadata>("ams/metadataV2__43994184.body", { applicationMetadata: [] }),
	commands: captured<{ config: Value[] }>("commands/load__43994184.body", { config: [] }),
});
if (!await kvGet<Metadata>("workspace", "application-metadata")) await kvSet("workspace", "application-metadata", defaults().metadata);
if (!await kvGet<Commands>("workspace", "commands")) await kvSet("workspace", "commands", defaults().commands);
const stored = async () => (await kvGet<Metadata>("workspace", "application-metadata")) ?? defaults().metadata;
const appId = (entry: Value) => typeof entry.id === "string" ? entry.id : (entry.id as { appId?: string } | undefined)?.appId;
const validate = (value: unknown) => {
	const body = value as Metadata | undefined;
	const errors: { path: string; message: string }[] = [];
	if (!Array.isArray(body?.applicationMetadata)) return [{ path: "/applicationMetadata", message: "expected an array" }];
	for (const [index, entry] of body.applicationMetadata.entries()) {
		if (!entry || typeof entry !== "object") errors.push({ path: `/applicationMetadata/${index}`, message: "expected an object" });
		else if (!appId(entry)) errors.push({ path: `/applicationMetadata/${index}/id`, message: "application id is required" });
	}
	return errors;
};

export const wireTitaniumConfigRoute = async ({ path, method, body, url }: Ctx) => {
	if (!path.startsWith(base)) return undefined;
	const action = path.slice(base.length);
	const metadata = await stored();
	const commands = (await kvGet<Commands>("workspace", "commands")) ?? { config: [] };
	if (method === "GET" && action === "application-metadata/read") return json(metadata);
	if (method === "PUT" && action === "application-metadata/validate") {
		const errors = validate(await body());
		return json({ valid: errors.length === 0, errors });
	}
	if (method === "PUT" && action === "application-metadata/write") {
		if (!currentUser().isAdmin) return json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, { status: 403 });
		const value = await body();
		const errors = validate(value);
		if (errors.length) return json({ valid: false, errors }, { status: 400 });
		await kvSet("workspace", "application-metadata", value);
		return json({ valid: true });
	}
	const track = url.searchParams.get("track") ?? "STABLE";
	if (method === "GET" && action === "authed") return json({ track, applications: metadata.applicationMetadata });
	if (method === "GET" && action === "unauthed") return json({ track, applications: metadata.applicationMetadata.filter((entry) => entry.isHidden !== true) });
	if (method === "GET" && action === "reloadable") return json({ track, reloadable: metadata.applicationMetadata.map(appId).filter((id): id is string => typeof id === "string") });
	if (method === "GET" && action === "server-version") return json({ version: "fossantir", applications: metadata.applicationMetadata.length });
	if (method === "GET" && action === "urls") return json({ applications: Object.fromEntries(metadata.applicationMetadata.filter((entry) => appId(entry)).map((entry) => [appId(entry) as string, entry.route ?? null])) });
	if (method === "GET" && action === "commands") return json(commands);
	if (method === "GET" && action === "resolvable-commands") return json({ config: commands.config.map((entry) => ({ renderableId: entry.applicationId, resolvedCommands: entry.commands ?? [] })) });
	if (method === "PUT" && action === "commands/ids") {
		const input = await body();
		const ids = new Set((Array.isArray(input) ? input : (input as { ids?: unknown[] })?.ids ?? []).map((entry) => typeof entry === "string" ? entry : (entry as { identifier?: string })?.identifier));
		return json({ config: commands.config.map((entry) => ({ ...entry, commands: (entry.commands as Value[] | undefined)?.filter((command) => ids.size === 0 || ids.has((command.commandId as { identifier?: string })?.identifier)) ?? [] })) });
	}
	if (method === "PUT" && action === "modules") {
		const input = await body() as { applicationIds?: string[] };
		const wanted = new Set(input?.applicationIds ?? []);
		return json({ modules: metadata.applicationMetadata.filter((entry) => wanted.size === 0 || wanted.has(appId(entry) ?? "")).map((entry) => ({ applicationId: entry.id, route: entry.route, opens: entry.opens ?? [] })) });
	}
	return undefined;
};
