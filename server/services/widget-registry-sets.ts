import { assertAccess, authorize, READ, readabilityFor } from "../lib/access";
import { resourceNotFound } from "../lib/conjure";
import { persistentMap } from "../lib/persistent-state";
import { byRid, me, resources, scheduleFlush } from "../lib/store";
import { type Ctx, json, type Service } from "../router";
import { viewedResources } from "./people";

type Json = Record<string, any>;
type WidgetSet = {
	rid: string;
	name: string;
	apiAccess: unknown;
	createdAt: string;
	createdBy: string;
	[key: string]: unknown;
};
type Release = { widgetSetRid: string; version: string; createdAt: string; createdBy: string; [key: string]: unknown };
type Widget = { rid: string; widgetSetRid: string; id: string; createdAt: string; [key: string]: unknown };

const prefix = "/widget-registry/api/widget-sets";
const { map: sets, save: saveSets } = await persistentMap<string, WidgetSet>("widget-registry-sets", "sets");
const { map: releases, save: saveReleases } = await persistentMap<string, Release>("widget-registry-sets", "releases");
const { map: widgets, save: saveWidgets } = await persistentMap<string, Widget>("widget-registry-sets", "widgets");

const parentOf = (input: Json) => {
	const wanted = [input.parentRid, input.parentFolderRid, "ri.compass.main.folder.proj-demo"].find((rid) => typeof rid === "string" && byRid(rid));
	return wanted ?? resources.find((item) => item.type === "compass-project")?.rid ?? null;
};

const noContent = () => new Response(null, { status: 204 });
const missingSet = (rid: string) => resourceNotFound("Default:NotFound", { widgetSetRid: rid });
const missingWidget = (rid: string) => resourceNotFound("Default:NotFound", { widgetRid: rid });
const releaseKey = (setRid: string, version: string) => `${setRid}@${version}`;
const itemsOf = (input: unknown, ...keys: string[]) => {
	if (Array.isArray(input)) return input;
	if (!input || typeof input !== "object") return [];
	for (const key of keys) {
		const value = (input as Json)[key];
		if (Array.isArray(value)) return value;
	}
	return [];
};
const itemValue = (item: unknown, ...keys: string[]) => {
	if (typeof item === "string") return item;
	if (!item || typeof item !== "object") return undefined;
	for (const key of keys) if (typeof (item as Json)[key] === "string") return (item as Json)[key] as string;
	return undefined;
};
const releasesOf = (setRid: string) =>
	[...releases.values()]
		.filter((item) => item.widgetSetRid === setRid)
		.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
const widgetsOf = (setRid: string) => [...widgets.values()].filter((item) => item.widgetSetRid === setRid);
const widgetReleases = (widget: Widget) => releasesOf(widget.widgetSetRid)
	.filter((release) => !Array.isArray(release.widgetRids) || release.widgetRids.includes(widget.rid))
	.map((release) => ({ ...release, widgetRid: widget.rid }));
const readableWidgets = async (items: Widget[]) => {
	const allowed = new Set<string>();
	for (const rid of new Set(items.map((item) => item.widgetSetRid))) if ((await authorize(rid, READ)).allowed) allowed.add(rid);
	return items.filter((item) => allowed.has(item.widgetSetRid));
};
export const hasWidgetSetRelease = (setRid: string, version: string) => releases.has(releaseKey(setRid, version));

const handle = async ({ path, method, body }: Ctx) => {
	const parts = path.slice(prefix.length).split("/").filter(Boolean).map(decodeURIComponent);
	const [a, b, c, d] = parts;

	if (!a) {
		if (method !== "POST") return undefined;
		const input = (await body()) ?? {};
		const set: WidgetSet = {
			...input,
			rid: `ri.widget-registry.main.widget-set.${crypto.randomUUID()}`,
			name: String(input.name ?? input.displayName ?? "Untitled widget set"),
			apiAccess: null,
			createdAt: new Date().toISOString(),
			createdBy: me.id,
		};
		sets.set(set.rid, set);
		resources.push({
			rid: set.rid,
			name: set.name,
			type: "widget-set",
			parent: parentOf(input),
			createdBy: me.id,
			createdAt: set.createdAt,
			updatedAt: set.createdAt,
		});
		viewedResources.set(set.rid, set.createdAt);
		scheduleFlush();
		await saveSets();
		return json(set);
	}

	if (a === "releases" && b === "bulk" && method === "PUT") {
		const input = (await body()) ?? {};
		const wanted = itemsOf(input, "releases", "widgetSets", "requests");
		const readable = await readabilityFor();
		return json({
			releases: wanted.flatMap((item) => {
				const setRid = itemValue(item, "widgetSetRid", "rid");
				const version = itemValue(item, "version", "widgetSetVersion");
				if (!setRid || !readable(setRid)) return [];
				if (version) return releases.get(releaseKey(setRid, version)) ?? [];
				return releasesOf(setRid);
			}),
		});
	}
	if (a === "widgets" && method === "PUT" && (b === "bulk" || (b === "id" && c === "bulk") || (b === "releases" && c === "bulk"))) {
		const input = (await body()) ?? {};
		const requested = itemsOf(input, "widgetRids", "widgetIds", "rids", "widgets", "requests");
		const wanted = requested.flatMap((item) => itemValue(item, b === "id" ? "widgetId" : "widgetRid", "id", "rid") ?? []);
		const found = await readableWidgets([...widgets.values()].filter((item) => wanted.includes(b === "id" ? item.id : item.rid)));
		if (b === "releases")
			return json({
				releases: found.flatMap((widget) => widgetReleases(widget).filter((release) => requested.some((item) => {
						const rid = itemValue(item, "widgetRid", "rid");
						const version = typeof item === "object" ? itemValue(item, "version", "widgetSetVersion") : undefined;
						return rid === widget.rid && (!version || version === release.version);
					}))),
			});
		return json({ widgets: found });
	}
	if (a === "parent" && b === "bulk" && method === "PUT") {
		const input = await body();
		const wanted = itemsOf(input, "widgetRids", "widgets", "requests").flatMap((item) => itemValue(item, "widgetRid", "rid") ?? []);
		const found = await readableWidgets([...widgets.values()].filter((item) => wanted.includes(item.rid)));
		return json({ widgetSets: Object.fromEntries(found.map((item) => [item.rid, sets.get(item.widgetSetRid)])) });
	}
	if (a === "parent" && b && method === "GET") {
		const widget = widgets.get(b);
		if (!widget) return missingWidget(b);
		await assertAccess(widget.widgetSetRid, READ);
		return json(sets.get(widget.widgetSetRid) ?? null);
	}

	const set = sets.get(a);
	if (!set) return missingSet(a);

	if (!b) {
		if (method === "GET") return json(set);
		if (method === "PUT") {
			Object.assign(set, (await body()) ?? {}, { rid: set.rid });
			const resource = byRid(set.rid);
			if (resource) {
				resource.name = String(set.name);
				resource.updatedAt = new Date().toISOString();
				scheduleFlush();
			}
			await saveSets();
			return json(set);
		}
		return undefined;
	}
	if (b === "api-access" && method === "PUT") {
		set.apiAccess = (await body()) ?? null;
		await saveSets();
		return noContent();
	}

	if (b === "releases") {
		if (method === "POST" && !c) {
			const input = (await body()) ?? {};
			const release: Release = {
				...input,
				widgetSetRid: a,
				version: String(input.version ?? input.widgetSetVersion ?? `0.0.${releasesOf(a).length + 1}`),
				createdAt: new Date().toISOString(),
				createdBy: me.id,
			};
			releases.set(releaseKey(a, release.version), release);
			await saveReleases();
			return json(release);
		}
		if (method === "GET" && !c) return json({ releases: releasesOf(a), nextPageToken: null });
		if (method === "PUT" && c === "bulk-delete") {
			const input = await body();
			const versions = itemsOf(input, "versions", "widgetSetVersions", "releases").flatMap((item) => itemValue(item, "version", "widgetSetVersion") ?? []);
			for (const version of versions) releases.delete(releaseKey(a, version));
			await saveReleases();
			return noContent();
		}
		const release = c ? releases.get(releaseKey(a, c)) : undefined;
		if (!release) return resourceNotFound("Widgets:WidgetSetReleaseNotFound", { widgetSetRid: a, version: c });
		if (method === "GET") return json(release);
		if (method === "DELETE") {
			releases.delete(releaseKey(a, c));
			await saveReleases();
			return noContent();
		}
		return undefined;
	}

	if (b === "widgets") {
		if (method === "POST" && !c) {
			const input = (await body()) ?? {};
			const widget: Widget = {
				...input,
				rid: `ri.widget-registry.main.widget.${crypto.randomUUID()}`,
				widgetSetRid: a,
				id: String(input.id ?? input.widgetId ?? crypto.randomUUID()),
				createdAt: new Date().toISOString(),
			};
			widgets.set(widget.rid, widget);
			await saveWidgets();
			return json(widget);
		}
		if (method === "GET" && !c) return json({ widgets: widgetsOf(a), nextPageToken: null });
		if (method === "GET" && c === "id" && d) {
			const found = widgetsOf(a).find((item) => item.id === d);
			return found ? json(found) : missingWidget(d);
		}
		const widget = c ? widgets.get(c) : undefined;
		if (!widget || widget.widgetSetRid !== a) return missingWidget(String(c));
		if (method === "GET" && !d) return json(widget);
		if (method === "DELETE" && !d) {
			widgets.delete(widget.rid);
			await saveWidgets();
			return noContent();
		}
		if (method === "GET" && d === "releases") {
			const values = widgetReleases(widget);
			if (!parts[4]) return json({ releases: values, nextPageToken: null });
			const release = values.find((item) => item.version === parts[4]);
			return release ? json(release) : resourceNotFound("Widgets:WidgetSetReleaseNotFound", { widgetSetRid: a, version: parts[4] });
		}
	}
	return undefined;
};

export default { name: "widget-registry-sets", prefix, handle } satisfies Service;
