import { authorize } from "../lib/access";
import { conjureErrorResponse, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { persistentMap } from "../lib/persistent-state";
import { me } from "../lib/store";
import { type Ctx, json, type Service } from "../router";
import { magritteSourceOf } from "./magritte-coordinator";

type Json = Record<string, any>;
type RegistryWebhook = {
	rid: string;
	apiName: string | null;
	allowOutboundApps: boolean;
	metadata: Json;
	versions: Array<{ version: number; definition: Json; createdAt: string; createdBy: string; outboundApplicationConfig: unknown }>;
	functions: { rid: string | null; published: boolean };
	createdAt: string;
	createdBy: string;
};

const prefix = "/webhooks/api/registry/v0";
const { map: registry, save } = await persistentMap<string, RegistryWebhook>("webhook-registry", "webhooks");

const noContent = () => new Response(null, { status: 204 });
const missing = (rid: string) => resourceNotFound("Webhooks:WebhookNotFound", { webhookRid: rid });
const owns = (webhook: RegistryWebhook) => currentUser().isAdmin || webhook.createdBy === currentUser().id;
const denied = () => conjureErrorResponse("PERMISSION_DENIED", "Webhooks:PermissionDenied");
const latest = (webhook: RegistryWebhook) => webhook.versions[webhook.versions.length - 1];
const mayRead = async (webhook: RegistryWebhook) => {
	if (owns(webhook)) return true;
	const parentRid = magritteSourceOf(String(latest(webhook).definition.sourceRid))?.parentRid;
	return Boolean(parentRid && (await authorize(parentRid)).allowed && (await authorize(webhook.rid)).allowed);
};
const visible = async () => {
	const webhooks = [...registry.values()];
	const allowed = await Promise.all(webhooks.map(mayRead));
	return webhooks.filter((_, index) => allowed[index]);
};
const readable = async (rids: string[]) => {
	const webhooks = await visible();
	return rids.flatMap((rid) => webhooks.find((webhook) => webhook.rid === rid) ?? []);
};
const view = (webhook: RegistryWebhook, version = latest(webhook)) => ({
	rid: webhook.rid,
	webhookRid: webhook.rid,
	apiName: webhook.apiName,
	allowWebhookUsageInOutboundApps: webhook.allowOutboundApps,
	metadata: { ...webhook.metadata, rid: webhook.rid, apiName: webhook.apiName },
	version: version.version,
	definition: version.definition,
	outboundApplicationConfig: version.outboundApplicationConfig,
	functions: webhook.functions,
	created: { time: webhook.createdAt, userId: webhook.createdBy },
});
const newVersion = (webhook: RegistryWebhook | null, definition: Json) => ({
	version: (webhook?.versions.length ?? 0) + 1,
	definition,
	createdAt: new Date().toISOString(),
	createdBy: me.id,
	outboundApplicationConfig: null,
});
const ridsOf = (input: unknown) =>
	(Array.isArray(input)
		? input
		: ((input as Json | null)?.webhookRids ??
			(input as Json | null)?.rids ??
			(input as Json | null)?.webhooks ??
			[])
	).map((value: unknown) => String(typeof value === "object" && value ? ((value as Json).webhookRid ?? (value as Json).rid) : value));
const sourceRidsOf = (input: unknown) =>
	(Array.isArray(input) ? input : ((input as Json | null)?.sourceRids ?? (input as Json | null)?.sources ?? [])).map((value: unknown) =>
		String(typeof value === "object" && value ? ((value as Json).sourceRid ?? (value as Json).rid) : value),
	);
const requiredScopes = (webhook: RegistryWebhook) => {
	const scopes = latest(webhook).definition.requiredScopes;
	return Array.isArray(scopes) ? scopes.map(String) : [];
};
const rest = ({ metadata, versions, ...definition }: Json) => ({ metadata, versions, definition });

const handle = async ({ path, method, body }: Ctx) => {
	const parts = path.slice(prefix.length).split("/").filter(Boolean).map(decodeURIComponent);
	const [a, b, c, d, e] = parts;

	if (!a) {
		if (method !== "POST") return undefined;
		const input = (await body()) ?? {};
		const webhook: RegistryWebhook = {
			rid: `ri.webhooks.main.webhook.${crypto.randomUUID()}`,
			apiName: typeof input.apiName === "string" && input.apiName ? input.apiName : null,
			allowOutboundApps: false,
			metadata: input.metadata ?? { name: input.name ?? "Untitled webhook", description: input.description ?? "" },
			versions: [],
			functions: { rid: null, published: false },
			createdAt: new Date().toISOString(),
			createdBy: me.id,
		};
		webhook.versions.push(newVersion(webhook, rest(input).definition));
		registry.set(webhook.rid, webhook);
		await save();
		return json(view(webhook));
	}

	if (a === "bulk" && !b && method === "POST") {
		const input = await body();
		const rids = ridsOf(input);
		const webhooks = Array.isArray(input) || input?.webhookRids ? await readable(rids) : await visible();
		return json({
			webhooks: Object.fromEntries(
				webhooks.map((webhook) => [
					webhook.rid,
					(input?.onlyLatestVersion ? [latest(webhook)] : webhook.versions).map((version) => view(webhook, version)),
				]),
			),
		});
	}
	if (a === "bulk" && b === "internal" && method === "GET")
		return json({ webhooks: Object.fromEntries((await visible()).map((webhook) => [webhook.rid, view(webhook)])) });
	if (a === "bulk" && b && method === "GET") {
		const found = registry.get(b);
		if (!found) return missing(b);
		if (!(await mayRead(found))) return denied();
		return json({ webhooks: found.versions.map((version) => view(found, version)) });
	}
	if (a === "webhooks-getLatestVersion" && method === "PUT") {
		const rids = ridsOf(await body());
		return json({ webhooksLatestVersions: (await readable(rids)).map((webhook) => view(webhook)) });
	}
	if (a === "webhooks-getRidsForSources" && method === "PUT") {
		const sources = sourceRidsOf(await body());
		const webhooks = await visible();
		return json({
			webhookRids: Object.fromEntries(
				sources.map((sourceRid) => [
					sourceRid,
					webhooks
						.filter((webhook) => latest(webhook).definition.sourceRid === sourceRid)
						.map((webhook) => webhook.rid),
				]),
			),
		});
	}
	if (a === "locators" && method === "POST") {
		const webhooks = await visible();
		const input = (await body()) ?? {};
		const locators = Array.isArray(input) ? input : (input.locators ?? []);
		return json({
			locators: Object.fromEntries(
				locators.flatMap((locator: unknown) => {
					const key = String(typeof locator === "object" && locator ? ((locator as Json).apiName ?? (locator as Json).rid) : locator);
					const found = webhooks.find((webhook) => webhook.rid === key || webhook.apiName === key);
					return found ? [[key, view(found)]] : [];
				}),
			),
		});
	}
	if (a === "plugins" && b === "magritte" && method === "GET")
		return json(
			(await visible()).flatMap((webhook) => {
				const plugin = latest(webhook).definition.magrittePlugin;
				return plugin ? [{ webhookRid: webhook.rid, ...plugin }] : [];
			}),
		);
	if (a === "resolveRequiredScopes" && method === "POST") {
		const requested = ridsOf(await body());
		return json({ scopes: [...new Set((await readable(requested)).flatMap(requiredScopes))] });
	}
	if (a === "webhooks" && b === "bulk" && c === "functionsRids" && method === "PUT") {
		const rids = ridsOf(await body());
		return json({ functionRids: Object.fromEntries((await readable(rids)).flatMap((webhook) => (webhook.functions.rid ? [[webhook.rid, webhook.functions.rid]] : []))) });
	}

	const rid = a === "webhooks" ? b : a;
	const tail = a === "webhooks" ? [c, d, e] : [b, c, d];
	const webhook = registry.get(rid);
	if (!webhook) return missing(rid);
	const reads = method === "GET" || (b === "version" && d === "duplicate");
	if (!(reads ? await mayRead(webhook) : owns(webhook))) return denied();

	if (a === "webhooks" && tail[0] === "functions") {
		if (method !== "PUT") return undefined;
		const input = (await body()) ?? {};
		if (tail[1] === "publish") webhook.functions.published = true;
		else webhook.functions.rid = String(input.functionRid ?? input.rid ?? `ri.function-registry.main.function.${crypto.randomUUID()}`);
		await save();
		return json(webhook.functions);
	}
	if (a === "webhooks" && tail[0] === "versions" && tail[2] === "outboundApplicationConfig" && method === "PUT") {
		const found = webhook.versions.find((item) => item.version === Number(tail[1]));
		if (!found) return resourceNotFound("Webhooks:VersionNotFound", { version: tail[1] });
		found.outboundApplicationConfig = (await body()) ?? null;
		await save();
		return noContent();
	}
	if (a === "webhooks") return undefined;

	if (!b) {
		if (method === "DELETE") {
			registry.delete(rid);
			await save();
			return noContent();
		}
		if (method === "POST") {
			webhook.versions.push(newVersion(webhook, rest((await body()) ?? {}).definition));
			await save();
			return json(view(webhook));
		}
		return undefined;
	}
	if (b === "metadata" && (method === "POST" || method === "PUT")) {
		webhook.metadata = (await body()) ?? {};
		await save();
		return noContent();
	}
	if (b === "api-name" && method === "POST") {
		const input = await body();
		webhook.apiName = typeof input === "string" ? input : String(input?.apiName ?? "");
		await save();
		return noContent();
	}
	if (b === "allow-webhook-usage-in-outbound-apps" && method === "POST") {
		const input = await body();
		webhook.allowOutboundApps = typeof input === "boolean" ? input : Boolean(input?.allow ?? true);
		await save();
		return noContent();
	}
	if (method === "GET" && b === "latest") return json(view(webhook));
	if (b === "version") {
		const found = webhook.versions.find((item) => item.version === Number(c));
		if (!found) return resourceNotFound("Webhooks:VersionNotFound", { version: c });
		if (method === "GET" && !d) return json(view(webhook, found));
		if (method === "POST" && d === "duplicate") {
			const copy: RegistryWebhook = {
				...structuredClone(webhook),
				rid: `ri.webhooks.main.webhook.${crypto.randomUUID()}`,
				apiName: null,
				versions: [newVersion(null, found.definition)],
				createdAt: new Date().toISOString(),
				createdBy: me.id,
			};
			registry.set(copy.rid, copy);
			await save();
			return json(view(copy));
		}
	}
	return undefined;
};

export default { name: "webhook-registry", prefix, handle } satisfies Service;
