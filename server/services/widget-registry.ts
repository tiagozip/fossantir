import { resourceNotFound } from "../lib/conjure";
import { persistentMap } from "../lib/persistent-state";
import { json, type Service } from "../router";
import { hasWidgetSetRelease } from "./widget-registry-sets";
import { currentUser } from "../lib/current-user";
import { saveWidgetTokenScope } from "../lib/widget-token-scope";
import { issueShortLivedToken } from "./multipass";
import { authorize, deniedResponse } from "../lib/access";

type Json = Record<string, any>;
type WidgetManifest = {
	rid: string;
	displayName: string;
	version: string;
	widgetSetRid: string;
	createdAt: string;
	createdBy?: string;
	widgets: Array<{ id: string; displayName: string; type: string }>;
};
type Sandbox = {
	sandboxRid: string;
	id: string;
	url: string;
	widgetsOrigin: string;
	[key: string]: unknown;
};

const { map: manifests, save: saveManifests } = await persistentMap<string, WidgetManifest>("widget-registry", "manifests");
const { map: sandboxes, save: saveSandboxes } = await persistentMap<string, Sandbox>("widget-registry", "sandboxes");
const { map: savedScopes, save: saveScopes } = await persistentMap<string, Json>("widget-registry", "scopes");

const scopeKey = (setRid: string, version: string) => `${setRid}@${version}`;
const scopeBody = (input: unknown) => {
	if (!input || typeof input !== "object") return {};
	const record = input as Json;
	return record.metadata && typeof record.metadata === "object" && !Array.isArray(record.metadata) ? record.metadata : record;
};
const scopeRequests = (input: unknown) => {
	if (Array.isArray(input)) return input;
	if (!input || typeof input !== "object") return [];
	const record = input as Json;
	for (const key of ["requests", "releases", "widgetSetReleases", "widgetSets"]) if (Array.isArray(record[key])) return record[key];
	return [];
};

const svc: Service = {
	name: "widgetRegistry",
	prefix: "/widget-registry/api",
	handle: async ({ path, method, body }) => {
		const rest = path.slice("/widget-registry/api".length);

		if (method === "POST" && rest === "/widgets/register") {
			const manifest = (await body()) as WidgetManifest;
			const existing = manifests.get(manifest.rid);
			if (existing?.createdBy && !currentUser().isAdmin && existing.createdBy !== currentUser().id)
				return json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, 403);
			manifests.set(manifest.rid, { ...manifest, createdBy: existing?.createdBy ?? currentUser().id });
			await saveManifests();
			return json({ success: true });
		}

		if (method === "POST" && rest === "/sandboxes/v4") {
			const input = ((await body()) ?? {}) as Json;
			const sandboxRid = `ri.widget-registry.main.sandbox.${crypto.randomUUID()}`;
			const sandbox: Sandbox = {
				...input,
				sandboxRid,
				id: crypto.randomUUID(),
				createdBy: currentUser().id,
				url: "http://localhost:5173/widget-set-assets/sandbox",
				widgetsOrigin: "http://localhost:5173",
			};
			sandboxes.set(sandboxRid, sandbox);
			await saveSandboxes();
			return json(sandbox);
		}

		if (rest.startsWith("/sandboxes/v4/")) {
			const sandboxRid = decodeURIComponent(rest.split("/")[3] ?? "");
			const sandbox = sandboxes.get(sandboxRid);
			if (!sandbox) return resourceNotFound("Default:NotFound", { sandboxRid });
			if (!currentUser().isAdmin && sandbox.createdBy !== currentUser().id)
				return json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, 403);
			if (method === "GET") return json(sandbox);
			if (method === "DELETE") {
				sandboxes.delete(sandboxRid);
				await saveSandboxes();
				return new Response(null, { status: 204 });
			}
		}

		if (rest.startsWith("/scope/")) {
			const parts = rest.slice("/scope/".length).split("/").filter(Boolean).map(decodeURIComponent);
			if (method === "POST" && parts.length === 2 && parts[1] === "token") {
				const sandbox = sandboxes.get(parts[0]);
				if (!sandbox) return resourceNotFound("Default:NotFound", { sandboxRid: parts[0] });
				if (!currentUser().isAdmin && sandbox.createdBy !== currentUser().id)
					return json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, 403);
				const input = ((await body()) ?? {}) as Json;
				if ((input.additionalResources !== undefined && !Array.isArray(input.additionalResources)) || (input.branchRid !== undefined && typeof input.branchRid !== "string"))
					return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
				const resources = input.additionalResources ?? [];
				const resourceRids: string[] = [];
				for (const resource of resources) {
					const type = resource?.type;
					const rid = resource?.[type];
					if (!["savedObjectSet", "temporaryObjectSet", "versionedObjectSet"].includes(type) || typeof rid !== "string" || !/^ri\.object-set\.[a-z0-9-]+\.(?:object-set|temporary-object-set|versioned-object-set)\.[a-f0-9-]+$/.test(rid))
						return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
					const decision = await authorize(rid);
					if (!decision.allowed) return deniedResponse(decision);
					resourceRids.push(rid);
				}
				const token = await issueShortLivedToken(`widget sandbox ${parts[0]}`, 300, currentUser().id, `widget-scope:${parts[0]}`);
				await saveWidgetTokenScope(token.id, { sandboxRid: parts[0], branchRid: input.branchRid ?? null, resourceRids });
				return json({ type: "success", success: { scopedToken: token.accessToken } });
			}
			if (parts.length === 4 && parts[1] === "release" && (parts[3] === "save" || parts[3] === "saved")) {
				const [setRid, , version, action] = parts;
				const key = scopeKey(setRid, version);
				if (method === "PUT" && action === "save") {
					if (!hasWidgetSetRelease(setRid, version))
						return resourceNotFound("Widgets:WidgetSetReleaseNotFound", { widgetSetRid: setRid, version });
					const input = await body();
					const metadata = input && typeof input === "object" ? scopeBody(input) : Object.fromEntries(
						[...manifests.values()]
							.filter((manifest) => manifest.widgetSetRid === setRid && manifest.version === version)
							.map((manifest) => [manifest.rid, manifest]),
					);
					savedScopes.set(key, metadata);
					await saveScopes();
					return json({ success: true, widgetSetRid: setRid, widgetSetVersion: version, metadata });
				}
				if (method === "GET" && action === "saved") {
					if (!savedScopes.has(key) && !hasWidgetSetRelease(setRid, version))
						return resourceNotFound("Widgets:WidgetSetReleaseNotFound", { widgetSetRid: setRid, version });
					return json({ metadata: savedScopes.get(key) ?? {} });
				}
			}
			if (method === "PUT" && rest === "/scope/saved/bulk") {
				const requested = scopeRequests(await body());
				const metadata = Object.fromEntries(
					requested.flatMap((entry: unknown) => {
						if (typeof entry === "string") return savedScopes.has(entry) ? [[entry, savedScopes.get(entry)]] : [];
						if (!entry || typeof entry !== "object") return [];
						const item = entry as Json;
						const setRid = String(item.widgetSetRid ?? item.rid ?? "");
						const version = String(item.widgetSetVersion ?? item.version ?? "");
						const key = scopeKey(setRid, version);
						const found = savedScopes.get(key);
						return found ? [[key, found]] : [];
					}),
				);
				return json({ metadata });
			}
		}

		if (method !== "GET") return undefined;

		if (rest === "/widgets") {
			const widgets = [...manifests.values()].map(
				({ rid, displayName, version, widgetSetRid }) => ({
					rid,
					displayName,
					version,
					widgetSetRid,
				}),
			);
			return json({ widgets, nextPageToken: null });
		}

		const match = rest.match(/^\/widgets\/([^/]+)\/manifest$/);
		if (!match) return undefined;

		const rid = match[1];
		const manifest = manifests.get(rid);
		if (!manifest) {
			return json(
				{
					errorCode: "NOT_FOUND",
					errorName: "Default:NotFound",
					errorInstanceId: crypto.randomUUID(),
					parameters: { widgetRid: rid },
				},
				{ status: 404 },
			);
		}
		return json(manifest);
	},
};

export default svc;
