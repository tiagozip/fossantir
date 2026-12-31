import { kvGet, kvWriter } from "../db";
import { readabilityFor } from "../lib/access";
import { currentUser } from "../lib/current-user";
import { me } from "../lib/store";
import { json, type Ctx } from "../router";
import type { ExtractRecord } from "./magritte-coordinator";

type StoredExtract = ExtractRecord & {
	extractConfig?: unknown;
	displayOptions?: unknown;
	version?: number;
	updatedAt?: string;
	branchName?: string;
	sparkProfiles?: unknown[];
	updatedBy?: string;
	createdBy?: string;
};
type History = Record<string, StoredExtract[]>;
const history: History = Object.assign(Object.create(null), await kvGet<History>("magritte-coordinator", "extract-history"));
const saveHistory = kvWriter("magritte-coordinator", "extract-history", () => history);

const ids = (value: any): string[] =>
	Array.isArray(value) ? value : (value?.sourceIds ?? value?.sourceRids ?? value?.extractIds ?? value?.extractRids ?? value?.ids ?? []);
const notFound = () => json({ errorCode: "NOT_FOUND", errorName: "Magritte:ExtractNotFound" }, { status: 404 });
const mayChange = (item: StoredExtract | undefined) => currentUser().isAdmin || (item?.createdBy !== undefined && item.createdBy === currentUser().id);
const denied = () => json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, { status: 403 });
const view = ({runner: _runner, updatedBy: _updatedBy, createdBy: _createdBy, ...item}: StoredExtract) => ({
	...item,
	extractName: item.name,
	sourceId: item.sourceRid,
	datasetId: item.datasetRid,
	extractConfig: item.extractConfig ?? { sourceAdapter: { type: "magritte-sap-source-adapter", sapType: "table", obj: item.tableName } },
});
const metadata = (item: StoredExtract) => ({
	created: { time: item.createdAt, userId: item.createdBy ?? me.id },
	lastModified: { time: item.updatedAt ?? item.createdAt, userId: item.updatedBy ?? item.createdBy ?? me.id },
});
const historyView = (item: StoredExtract) => ({
	storedExtract: view(item),
	extractVersionNumber: item.version ?? 1,
	versionMetadata: metadata(item).lastModified,
});

export const readableExtracts = async <T extends { datasetRid: string }>(items: T[]) => {
	const readable = await readabilityFor();
	return items.filter((item) => !item.datasetRid || readable(item.datasetRid));
};

export const handleExtractStore = async (
	ctx: Pick<Ctx, "body" | "method">,
	parts: string[],
	extracts: StoredExtract[],
	save: () => Promise<unknown>,
	mayConnect: (sourceRid: string, datasetRid: string) => Promise<boolean>,
) => {
	const [, second, third, fourth, fifth] = parts;
	const { method } = ctx;
	if (second === "extract" && third === "history") {
		if (method === "POST" && !fourth) {
			const req = await ctx.body();
			const requested = ids(req);
			const versionsOf = async (id: string) => {
				const versions = history[id] ?? [];
				const latest = extracts.find((item) => item.rid === id) ?? versions.at(-1);
				return latest && (await readableExtracts([latest])).length ? versions : [];
			};
			const single = req?.extractId ?? req?.extractRid;
			if (typeof single === "string") {
				const from = req.fromExtractVersionNumber;
				if (from !== undefined && (!Number.isInteger(from) || from < 1)) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
				const versions = (await versionsOf(single)).filter((item) => from === undefined || (item.version ?? 1) <= from).sort((a, b) => (b.version ?? 1) - (a.version ?? 1));
				return json({ storedExtractHistories: Object.fromEntries(versions.slice(0, 100).map((item) => [String(item.version), historyView(item)])) });
			}
			return json(Object.fromEntries(await Promise.all(requested.map(async (id) => [id, (await versionsOf(id)).map(view)]))));
		}
		if (method === "DELETE" && fourth && fifth) {
			if (!mayChange(extracts.find((item) => item.rid === fourth) ?? history[fourth]?.[0])) return denied();
			const versions = history[fourth];
			const index = versions?.findIndex((item) => String(item.version) === fifth) ?? -1;
			if (index < 0) return notFound();
			versions.splice(index, 1);
			await saveHistory();
			return json({});
		}
	}
	if (second === "extract" && !third && method === "POST") {
		const req = (await ctx.body()) ?? {};
		const rid = String(req.rid ?? req.extractId ?? `ri.magritte.main.extract.${crypto.randomUUID()}`);
		if (extracts.some((item) => item.rid === rid)) return json({ errorCode: "CONFLICT", errorName: "Default:Conflict" }, { status: 409 });
		const item: StoredExtract = {
			rid,
			name: String(req.extractName ?? req.name ?? "Untitled extract"),
			sourceRid: String(req.sourceId ?? req.sourceRid ?? ""),
			datasetRid: String(req.datasetId ?? req.datasetRid ?? ""),
			tableName: String(req.tableName ?? req.extractName ?? req.name ?? ""),
			createdAt: new Date().toISOString(),
			branchName: req.branchName,
			extractConfig: req.extractConfig,
			displayOptions: req.displayOptions,
			sparkProfiles: Array.isArray(req.sparkProfiles) ? req.sparkProfiles : undefined,
			updatedBy: currentUser().id,
			createdBy: currentUser().id,
			version: 1,
		};
		if (!(await mayConnect(item.sourceRid, item.datasetRid))) return denied();
		extracts.push(item);
		history[rid] = [structuredClone(item)];
		await save();
		await saveHistory();
		return json(rid);
	}
	if (second === "extract" && third && (!fourth || fourth === "display-options")) {
		const item = extracts.find((entry) => entry.rid === third);
		if (!item) return notFound();
		if (["DELETE", "PUT"].includes(method) && !mayChange(item)) return denied();
		if (!(await readableExtracts([item])).length) return notFound();
		if (method === "GET" && !fourth) return json(view(item));
		if (method === "DELETE" && !fourth) {
			extracts.splice(extracts.indexOf(item), 1);
			await save();
			return json({});
		}
		if (method === "PUT") {
			const req = (await ctx.body()) ?? {};
			if (fourth) item.displayOptions = req;
			else {
				const sourceRid = String(req.sourceId ?? req.sourceRid ?? item.sourceRid);
				const datasetRid = String(req.datasetId ?? req.datasetRid ?? item.datasetRid);
				if (!(await mayConnect(sourceRid, datasetRid))) return denied();
				item.name = String(req.extractName ?? req.name ?? item.name);
				item.sourceRid = sourceRid;
				item.datasetRid = datasetRid;
				item.tableName = String(req.tableName ?? item.tableName);
				if (typeof req.branchName === "string") item.branchName = req.branchName;
				if (req.extractConfig !== undefined) item.extractConfig = req.extractConfig;
				if (Array.isArray(req.sparkProfiles)) item.sparkProfiles = req.sparkProfiles;
			}
			item.updatedAt = new Date().toISOString();
			item.updatedBy = currentUser().id;
			item.version = (item.version ?? 1) + 1;
			history[third] = [...(history[third] ?? []), structuredClone(item)];
			await save();
			await saveHistory();
			return json(view(item));
		}
	}
	if (second !== "extracts") return undefined;
	const readable = await readableExtracts(extracts);
	if (!third && method === "GET") return json(readable.map(view));
	if (method !== "POST") return undefined;
	if (third === "metadata") {
		const requested = ids(await ctx.body());
		return json(Object.fromEntries(readable.filter((item) => requested.includes(item.rid)).map((item) => [item.rid, metadata(item)])));
	}
	if (third === "source") {
		const requested = ids(await ctx.body());
		return json(Object.fromEntries(requested.map((id) => [id, readable.filter((item) => item.sourceRid === id).map((item) => item.rid)])));
	}
	if (third === "count") {
		const requested = ids(await ctx.body());
		return json(Object.fromEntries(requested.map((id) => [id, readable.filter((item) => item.sourceRid === id).length])));
	}
	if (third === "page") {
		const req = (await ctx.body()) ?? {};
		const source = req.sourceId ?? req.sourceRid;
		const matches = readable.filter((item) => !source || item.sourceRid === source);
		const start = Math.max(0, Number(req.pageToken) || 0);
		const size = Math.max(1, Math.min(500, Number(req.pageSize) || 100));
		return json({ values: matches.slice(start, start + size).map(view), nextPageToken: start + size < matches.length ? String(start + size) : null });
	}
	return undefined;
};
