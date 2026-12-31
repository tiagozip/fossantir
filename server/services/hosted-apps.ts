import { kvGet, kvSet, pg } from "../db";
import { currentUser } from "../lib/current-user";
import { me, now } from "../lib/store";
import { json, type Service } from "../router";

type HostedFile = { type: string; base64: string };
type HostedApp = {
	name: string;
	files: Record<string, HostedFile>;
	updatedAt: string;
	updatedBy: string;
};

const prefix = "/fossantir/apps";
const APPS = "hosted-apps";
const NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;
const KEY = /^[A-Za-z0-9._-]{1,128}$/;
const MAX_FILE = 2_000_000;
const MAX_VALUE = 200_000;

const types: Record<string, string> = {
	html: "text/html; charset=utf-8",
	js: "text/javascript; charset=utf-8",
	css: "text/css; charset=utf-8",
	json: "application/json; charset=utf-8",
	svg: "image/svg+xml",
	png: "image/png",
	ico: "image/x-icon",
	txt: "text/plain; charset=utf-8",
};

const error = (status: number, errorName: string, parameters = {}) =>
	json(
		{
			errorCode:
				status === 404
					? "NOT_FOUND"
					: status === 403
						? "PERMISSION_DENIED"
						: "INVALID_ARGUMENT",
			errorName,
			errorInstanceId: crypto.randomUUID(),
			parameters,
		},
		{ status },
	);

const stateNamespace = (app: string) => `hosted-app-state:${app}`;

const summary = (app: HostedApp) => ({
	name: app.name,
	url: `${prefix}/${app.name}/`,
	files: Object.keys(app.files).sort(),
	updatedAt: app.updatedAt,
	updatedBy: app.updatedBy,
});

const deploy = async (name: string, body: any) => {
	const list = body?.files;
	if (!Array.isArray(list) || !list.length)
		return error(400, "HostedApps:NoFiles");
	const files: Record<string, HostedFile> = {};
	for (const entry of list) {
		const path = String(entry?.path ?? "");
		if (!/^[A-Za-z0-9._/-]+$/.test(path) || path.includes(".."))
			return error(400, "HostedApps:InvalidPath", { path });
		const base64 = String(entry?.contentBase64 ?? "");
		if (base64.length > MAX_FILE)
			return error(400, "HostedApps:FileTooLarge", { path });
		const ext = path.split(".").pop() ?? "";
		files[path] = { type: types[ext] ?? "application/octet-stream", base64 };
	}
	if (!files["index.html"]) return error(400, "HostedApps:MissingIndex");
	const app: HostedApp = { name, files, updatedAt: now(), updatedBy: me.id };
	await kvSet(APPS, name, app);
	return json(summary(app));
};

const serve = async (name: string, rest: string) => {
	const app = await kvGet<HostedApp>(APPS, name);
	if (!app) return new Response("app not found", { status: 404 });
	const file = app.files[rest || "index.html"];
	if (!file) return new Response("file not found", { status: 404 });
	return new Response(Buffer.from(file.base64, "base64"), {
		headers: {
			"content-type": file.type,
			"cache-control": "no-cache",
			"x-content-type-options": "nosniff",
		},
	});
};

const state = async (
	method: string,
	app: string,
	key: string | undefined,
	body: () => Promise<any>,
) => {
	if (!(await kvGet<HostedApp>(APPS, app)))
		return error(404, "HostedApps:AppNotFound", { app });
	const namespace = stateNamespace(app);
	if (!key) {
		if (method !== "GET") return undefined;
		const rows =
			await pg`select key, value, updated_at from kv where namespace = ${namespace} order by updated_at desc limit 500`;
		return json({
			data: rows.map((row: any) => ({
				key: row.key,
				updatedAt: new Date(row.updated_at).toISOString(),
				value: row.value,
			})),
		});
	}
	if (!KEY.test(key)) return error(400, "HostedApps:InvalidKey", { key });
	if (method === "GET") {
		const value = await kvGet(namespace, key);
		if (value === undefined)
			return error(404, "HostedApps:KeyNotFound", { key });
		return json({ key, value });
	}
	if (method === "PUT") {
		const value = (await body())?.value;
		if (value === undefined) return error(400, "HostedApps:MissingValue");
		if (JSON.stringify(value).length > MAX_VALUE)
			return error(400, "HostedApps:ValueTooLarge", { key });
		await kvSet(namespace, key, value);
		return json({ key, value });
	}
	if (method === "DELETE") {
		await pg`delete from kv where namespace = ${namespace} and key = ${key}`;
		return new Response(null, { status: 204 });
	}
	return undefined;
};

export const hostedApps: Service = {
	name: "hosted-apps",
	prefix,
	handle: async ({ path, method, body }) => {
		const parts = path.slice(prefix.length).split("/").filter(Boolean);
		if (parts[0] === "api") {
			if (parts.length === 1 && method === "GET") {
				const rows =
					await pg`select value from kv where namespace = ${APPS} order by key`;
				return json({ data: rows.map((row: any) => summary(row.value)) });
			}
			const name = parts[1] ?? "";
			if (!NAME.test(name)) return error(400, "HostedApps:InvalidName", { name });
			if (parts.length === 2) {
				if (method === "PUT") {
					if (!currentUser().isAdmin)
						return error(403, "HostedApps:AdminRequired");
					return deploy(name, await body());
				}
				if (method === "GET") {
					const app = await kvGet<HostedApp>(APPS, name);
					return app ? json(summary(app)) : error(404, "HostedApps:AppNotFound", { app: name });
				}
				return undefined;
			}
			if (parts[2] === "state" && parts.length <= 4)
				return state(method, name, parts[3], body);
			return undefined;
		}
		const name = parts[0] ?? "";
		if (method !== "GET" || !NAME.test(name)) return undefined;
		if (!path.slice(prefix.length + name.length + 1))
			return new Response(null, {
				status: 302,
				headers: { location: `${prefix}/${name}/` },
			});
		return serve(name, parts.slice(1).join("/"));
	},
};
