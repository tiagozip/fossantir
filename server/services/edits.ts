import { authorize, READ, WRITE } from "../lib/access";
import { type Ctx, json, type Service } from "../router";
import { createBackup } from "./backup";
import { cast, type ObjectType, objectTypes } from "./phonograph2-objects";

export type ObjectRef = {
	objectTypeRid: string;
	primaryKey: Record<string, unknown>;
};

export type EditEntry = {
	edit: { type: "create" | "modify" | "delete" } & Record<string, unknown>;
	attribution: { timestamp: string; user: string };
	editsVersion: string;
	actionRid?: string;
	actionTypeRid?: string;
	owningRid?: string;
};

export type EditLogRow = {
	object: ObjectRef;
	entry: EditEntry;
	branchRid?: string;
	scenarioRid?: string;
	owningRid?: string;
	ontologyRid?: string;
};

export const editLog: EditLogRow[] = [];

const permittedRows = async (operation: string) => {
	const decisions = new Map<string, boolean>();
	for (const row of editLog) {
		const rid = row.object.objectTypeRid;
		if (!decisions.has(rid)) decisions.set(rid, (await authorize(rid, operation)).allowed);
	}
	return (row: EditLogRow) => decisions.get(row.object.objectTypeRid) === true;
};

const EDITS_PREFIX = "/edits/api";
const ACTIONS_PREFIX = "/actions/api";

const HISTORY_PATHS = new Set([
	"/edits-history/actions/getObjectEdits",
	"/edits-history/actions/getObjectEditsWithFilters",
]);

const pageSizeOf = (size: unknown) =>
	typeof size === "number" && Number.isInteger(size) && size > 0
		? Math.min(size, 100)
		: 25;

const offsetOf = (token: unknown) =>
	Math.max(0, Number.parseInt(String(token ?? 0), 10) || 0);

const unwrapValue = (candidate: unknown): unknown =>
	candidate &&
	typeof candidate === "object" &&
	!Array.isArray(candidate) &&
	"type" in candidate
		? (candidate as Record<string, unknown>)[
				String((candidate as Record<string, unknown>).type)
			]
		: candidate;

const keyNames = (key: Record<string, unknown>) =>
	Object.fromEntries(Object.entries(key).map(([name, value]) => [name.replace(/^ri\.ontology\.main\.property\.[^.]+\./, ""), value]));

const typesByRid = () => new Map(objectTypes().map((type) => [type.rid, type]));

const propertyValues = (type: ObjectType, values: Record<string, unknown>) =>
	Object.fromEntries(
		type.fields
			.filter((field) => field.name in values)
			.map((field) => [`ri.ontology.main.property.${type.id}.${field.name}`, cast(field, values[field.name] == null ? undefined : String(values[field.name]))]),
	);

const entryView = ({ object, entry }: EditLogRow, type?: ObjectType): EditEntry => {
	const { properties, previous, ...edit } = entry.edit as EditEntry["edit"] & { properties?: Record<string, unknown>; previous?: Record<string, unknown> };
	if (!type || !properties || type.rid !== object.objectTypeRid) return entry;
	const sources = (values: Record<string, unknown>) => ({ datasources: { [type.datasetRid]: { properties: propertyValues(type, values) } } });
	if (edit.type === "delete") return { ...entry, edit: { ...edit, properties, delete: { previousValues: sources(properties) } } };
	if (edit.type === "create") return { ...entry, edit: { ...edit, properties, create: { edits: sources(properties) } } };
	const changed = Object.keys(properties).filter((name) => properties[name] !== previous?.[name]);
	const pick = (values: Record<string, unknown> = {}) => Object.fromEntries(changed.filter((name) => name in values).map((name) => [name, values[name]]));
	return { ...entry, edit: { ...edit, properties, modify: { edits: sources(pick(properties)), previousValues: sources(pick(previous)) } } };
};

const samePrimaryKey = (
	a: Record<string, unknown>,
	b: Record<string, unknown>,
) =>
	Object.keys(a).length === Object.keys(b).length &&
	Object.entries(a).every(([key, value]) => {
		const left = unwrapValue(value);
		const right = unwrapValue(b[key]);
		return (
			left !== undefined &&
			right !== undefined &&
			String(left) === String(right)
		);
	});

const sameObject = (a: ObjectRef, b: ObjectRef) =>
	a.objectTypeRid === b.objectTypeRid &&
	samePrimaryKey(keyNames(a.primaryKey), keyNames(b.primaryKey));

const matchesObjectId = (rowType: string, target: string) =>
	rowType === target || rowType.endsWith(`.${target}`);

const invalidArgument = (message: string) =>
	json(
		{
			errorCode: "INVALID_ARGUMENT",
			errorName: "Default:InvalidArgument",
			errorInstanceId: crypto.randomUUID(),
			parameters: { message },
		},
		{ status: 400 },
	);

const isOldestFirst = (sortOrder: unknown) => {
	if (sortOrder === "OLDEST_FIRST" || sortOrder === "oldestToNewest")
		return true;
	if (sortOrder && typeof sortOrder === "object" && "type" in sortOrder) {
		const t = (sortOrder as { type?: string }).type;
		return t === "oldestFirst" || t === "oldestToNewest";
	}
	return false;
};

const matchesScope = (
	row: EditLogRow,
	scope: {
		branchRid?: string | null;
		scenarioRid?: string | null;
		owningRid?: string | null;
		ontologyRid?: string | null;
	},
) => {
	if (scope.branchRid && (row.branchRid ?? "master") !== scope.branchRid)
		return false;
	if (scope.scenarioRid && row.scenarioRid !== scope.scenarioRid) return false;
	if (!scope.scenarioRid && row.scenarioRid) return false;
	if (
		scope.owningRid &&
		(row.owningRid ?? row.entry.owningRid) &&
		(row.owningRid ?? row.entry.owningRid) !== scope.owningRid
	)
		return false;
	if (
		scope.ontologyRid &&
		row.ontologyRid &&
		row.ontologyRid !== scope.ontologyRid
	)
		return false;
	return true;
};

const matchesFilter = (row: EditLogRow, filter: unknown): boolean => {
	if (!filter || typeof filter !== "object") return true;
	const f = filter as Record<string, unknown>;
	const kind = typeof f.type === "string" ? f.type : undefined;
	const inner = (
		kind && f[kind] && typeof f[kind] === "object" ? f[kind] : f
	) as Record<string, unknown>;

	if (kind === "noFilter") return true;
	if (kind === "andFilter" || Array.isArray(f.filters)) {
		const list = (inner.filters ?? f.filters) as unknown[];
		return Array.isArray(list)
			? list.every((item) => matchesFilter(row, item))
			: true;
	}
	if (kind === "orFilter") {
		const list = inner.filters as unknown[];
		return Array.isArray(list)
			? list.some((item) => matchesFilter(row, item))
			: true;
	}
	if (kind === "notFilter") return !matchesFilter(row, inner.filter);

	if (
		kind === "timestampFilter" ||
		"startTimeInclusive" in inner ||
		"endTimeExclusive" in inner
	) {
		const ts = Date.parse(row.entry.attribution.timestamp);
		if (Number.isNaN(ts)) return false;
		if (typeof inner.startTimeInclusive === "string") {
			const start = Date.parse(inner.startTimeInclusive);
			if (!Number.isNaN(start) && ts < start) return false;
		}
		if (typeof inner.endTimeExclusive === "string") {
			const end = Date.parse(inner.endTimeExclusive);
			if (!Number.isNaN(end) && ts >= end) return false;
		}
		return true;
	}

	if (kind === "actionRids" || Array.isArray(inner.actionRids)) {
		const rids = (inner.actionRids ?? []) as string[];
		return Boolean(row.entry.actionRid && rids.includes(row.entry.actionRid));
	}
	if (
		kind === "actionTypeRids" ||
		kind === "actionTypeRidFilter" ||
		Array.isArray(inner.actionTypeRids)
	) {
		const rids = (inner.actionTypeRids ?? []) as string[];
		return Boolean(
			row.entry.actionTypeRid && rids.includes(row.entry.actionTypeRid),
		);
	}
	if (
		kind === "userIds" ||
		kind === "userFilter" ||
		Array.isArray(inner.userIds) ||
		Array.isArray(inner.users)
	) {
		const users = (inner.userIds ?? inner.users ?? []) as string[];
		return users.includes(row.entry.attribution.user);
	}
	return true;
};

const scopeFrom = (url: URL, req: Record<string, unknown>) => ({
	branchRid:
		url.searchParams.get("branchRid") ??
		(typeof req.branchRid === "string" ? req.branchRid : null),
	scenarioRid:
		url.searchParams.get("scenarioRid") ??
		(typeof req.scenarioRid === "string" ? req.scenarioRid : null),
	owningRid:
		url.searchParams.get("owningRid") ??
		(typeof req.owningRid === "string" ? req.owningRid : null),
	ontologyRid:
		url.searchParams.get("ontologyRid") ??
		(typeof req.ontologyRid === "string" ? req.ontologyRid : null),
});

const modKindOf = (type: string) =>
	type === "create"
		? "ADD"
		: type === "delete"
			? "DELETE"
			: type === "modify"
				? "MODIFY"
				: type.toUpperCase();

const handleRest = async (
	rest: string,
	{ method, url, body }: Ctx,
): Promise<Response | undefined> => {
	if (method === "POST" && HISTORY_PATHS.has(rest)) {
		const req = (await body()) ?? {};
		const object: ObjectRef | undefined = req?.object;
		if (!object?.objectTypeRid || !object.primaryKey)
			return invalidArgument(
				"object with objectTypeRid and primaryKey is required",
			);

		const scope = scopeFrom(url, req);
		const readable = await permittedRows(READ);
		const matches = editLog.filter(
			(row) =>
				readable(row) &&
				sameObject(row.object, object) &&
				matchesScope(row, scope) &&
				matchesFilter(row, req.filter),
		);
		if (!isOldestFirst(req.sortOrder)) matches.reverse();

		const size = pageSizeOf(req.pageSize);
		const start = offsetOf(req.pageToken);
		const nextStart = start + size;

		const types = typesByRid();
		return json({
			edits: matches.slice(start, nextStart).map((row) => entryView(row, types.get(row.object.objectTypeRid))),
			nextPageToken: nextStart < matches.length ? String(nextStart) : null,
		});
	}

	if (
		method === "POST" &&
		rest === "/edits-history/actions/getObjectTypeEdits"
	) {
		const req = (await body()) ?? {};
		const objectTypeRid =
			typeof req?.objectTypeRid === "string" ? req.objectTypeRid : undefined;
		if (!objectTypeRid) return invalidArgument("objectTypeRid is required");

		const scope = scopeFrom(url, req);
		const readable = await permittedRows(READ);
		const matches = editLog.filter(
			(row) =>
				readable(row) &&
				matchesObjectId(row.object.objectTypeRid, objectTypeRid) &&
				matchesScope(row, scope) &&
				matchesFilter(row, req.filter),
		);
		if (!isOldestFirst(req.sortOrder)) matches.reverse();

		const size = pageSizeOf(req.pageSize);
		const start = offsetOf(req.pageToken);
		const nextStart = start + size;

		const types = typesByRid();
		return json({
			edits: matches.slice(start, nextStart).map((row) => {
				const type = types.get(row.object.objectTypeRid);
				return { primaryKey: type ? propertyValues(type, row.object.primaryKey) : row.object.primaryKey, objectEdit: entryView(row, type) };
			}),
			nextPageToken: nextStart < matches.length ? String(nextStart) : null,
		});
	}

	if (
		method === "POST" &&
		rest === "/edits-history/actions/getBulkObjectEdits"
	) {
		const req = (await body()) ?? {};
		const locators: ObjectRef[] | undefined = Array.isArray(req?.objectLocators)
			? req.objectLocators
			: undefined;
		if (!locators) return invalidArgument("objectLocators array is required");

		const scope = scopeFrom(url, req);
		const readable = await permittedRows(READ);
		const matches = editLog.filter(
			(row) =>
				readable(row) &&
				locators.some((locator) => sameObject(row.object, locator)) &&
				matchesScope(row, scope) &&
				matchesFilter(row, req.filter),
		);
		if (!isOldestFirst(req.sortOrder)) matches.reverse();

		const size = pageSizeOf(req.pageSize);
		const start = offsetOf(req.pageToken);
		const nextStart = start + size;

		const types = typesByRid();
		return json({
			edits: matches.slice(start, nextStart).map((row) => ({
				objectLocator: locators.find((locator) => sameObject(row.object, locator)),
				objectEdit: entryView(row, types.get(row.object.objectTypeRid)),
			})),
			nextPageToken: nextStart < matches.length ? String(nextStart) : null,
		});
	}

	if (
		method === "POST" &&
		rest === "/edits-history/actions/getEditsHistoryStatus"
	) {
		const req = (await body()) ?? {};
		const singleRid =
			typeof req?.objectTypeRid === "string" ? req.objectTypeRid : undefined;
		const rids: string[] = Array.isArray(req?.objectTypeRids)
			? req.objectTypeRids.filter((r: unknown) => typeof r === "string")
			: singleRid
				? [singleRid]
				: [];
		const readable = await permittedRows(READ);
		const statuses = Object.fromEntries(
			rids.map((rid) => [
				rid,
				{
					status: "INITIALIZED",
					type: "initialized",
					initialized: {},
					editCount: editLog.filter((row) => readable(row) && matchesObjectId(row.object.objectTypeRid, rid) && matchesScope(row, scopeFrom(url, req))).length,
				},
			]),
		);
		return json({
			status: "INITIALIZED",
			editsHistoryStatus: "INITIALIZED",
			statuses,
			objectTypeStatuses: statuses,
		});
	}

	if (
		method === "POST" &&
		rest === "/edits-history/actions/deleteEditsHistoryObjectTypes"
	) {
		const req = (await body()) ?? {};
		const scope = scopeFrom(url, req);
		const targets: string[] = [
			...(Array.isArray(req?.objectTypeRids) ? req.objectTypeRids : []),
			...(Array.isArray(req?.objectTypeIds) ? req.objectTypeIds : []),
			...(typeof req?.objectTypeRid === "string" ? [req.objectTypeRid] : []),
			...(typeof req?.objectTypeId === "string" ? [req.objectTypeId] : []),
		].filter((v): v is string => typeof v === "string");
		if (!targets.length) return invalidArgument("objectTypeRids is required");

		const writable = await permittedRows(WRITE);
		let deletedCount = 0;
		for (let i = editLog.length - 1; i >= 0; i--) {
			const row = editLog[i];
			if (!writable(row) || !matchesScope(row, scope)) continue;
			if (
				targets.some((target) =>
					matchesObjectId(row.object.objectTypeRid, target),
				)
			) {
				await createBackup({
					objectTypeRid: row.object.objectTypeRid,
					primaryKey: row.object.primaryKey,
					ontologyVersion: row.ontologyRid ?? "master",
					expiration: new Date(Date.now() + 30 * 86400000).toISOString(),
					payload: row,
				});
				editLog.splice(i, 1);
				deletedCount++;
			}
		}
		return json({ deletedObjectTypeRids: targets, deletedCount });
	}

	if (method === "DELETE" && rest === "/edits") {
		const req = (await body()) ?? {};
		const scope = scopeFrom(url, req);
		const targetTypes: string[] = [
			...(Array.isArray(req?.objectTypeRids) ? req.objectTypeRids : []),
			...(Array.isArray(req?.objectTypeIds) ? req.objectTypeIds : []),
			...(typeof req?.objectTypeRid === "string" ? [req.objectTypeRid] : []),
			...(typeof req?.objectTypeId === "string" ? [req.objectTypeId] : []),
		].filter((v): v is string => typeof v === "string");
		const locators: ObjectRef[] = Array.isArray(
			req?.locators ?? req?.objectLocators,
		)
			? (req.locators ?? req.objectLocators)
			: [];

		const writable = await permittedRows(WRITE);
		let deletedCount = 0;
		for (let i = editLog.length - 1; i >= 0; i--) {
			const row = editLog[i];
			if (!writable(row) || !matchesScope(row, scope)) continue;
			const matchesType =
				targetTypes.length > 0 &&
				targetTypes.some((t) => matchesObjectId(row.object.objectTypeRid, t));
			const matchesLocator =
				locators.length > 0 &&
				locators.some((loc) => {
					const typeId =
						loc.objectTypeRid ??
						(loc as unknown as { objectTypeId?: string }).objectTypeId ??
						"";
					return (
						matchesObjectId(row.object.objectTypeRid, typeId) &&
						samePrimaryKey(row.object.primaryKey, loc.primaryKey ?? {})
					);
				});
			if (
				(targetTypes.length === 0 && locators.length === 0) ||
				matchesType ||
				matchesLocator
			) {
				editLog.splice(i, 1);
				deletedCount++;
			}
		}
		return json({ deletedCount });
	}

	if (method === "POST" && rest === "/edits/compact") {
		const req = (await body()) ?? {};
		const scope = scopeFrom(url, req);
		const target = (req?.target ?? req?.compactionTarget ?? req) as Record<
			string,
			unknown
		>;
		const targetKind =
			typeof target?.type === "string" ? target.type : undefined;
		const objectTypeId =
			typeof target?.objectTypeId === "string"
				? target.objectTypeId
				: typeof target?.objectTypeRid === "string"
					? target.objectTypeRid
					: undefined;
		const locators = (
			Array.isArray(target?.locators) ? target.locators : []
		) as Array<{
			objectTypeRid?: string;
			objectTypeId?: string;
			primaryKey?: Record<string, unknown>;
		}>;

		const writable = await permittedRows(WRITE);
		const matchesTarget = (row: EditLogRow) => {
			if (!writable(row) || !matchesScope(row, scope)) return false;
			if (targetKind === "objectTypeId" || objectTypeId) {
				return Boolean(
					objectTypeId &&
						matchesObjectId(row.object.objectTypeRid, objectTypeId),
				);
			}
			if (targetKind === "locators" || locators.length > 0) {
				return locators.some((loc) => {
					const tid = loc.objectTypeRid ?? loc.objectTypeId ?? "";
					return (
						matchesObjectId(row.object.objectTypeRid, tid) &&
						samePrimaryKey(row.object.primaryKey, loc.primaryKey ?? {})
					);
				});
			}
			return true;
		};

		const keptIndices = new Set<number>();
		const seenObjects = new Set<string>();
		let compactedCount = 0;

		for (let i = editLog.length - 1; i >= 0; i--) {
			const row = editLog[i];
			if (!matchesTarget(row)) {
				keptIndices.add(i);
				continue;
			}
			const key = `${row.object.objectTypeRid}:${JSON.stringify(
				Object.entries(row.object.primaryKey)
					.sort(([a], [b]) => a.localeCompare(b))
					.map(([k, v]) => [k, String(unwrapValue(v))]),
			)}`;
			if (!seenObjects.has(key)) {
				seenObjects.add(key);
				keptIndices.add(i);
			} else {
				compactedCount++;
			}
		}

		if (compactedCount > 0) {
			const next = editLog.filter((_, index) => keptIndices.has(index));
			editLog.length = 0;
			editLog.push(...next);
		}
		return json({ compactedCount });
	}

	if (method === "POST" && rest === "/edits/deleteEditsHistoryEntries") {
		const req = (await body()) ?? {};
		const scope = scopeFrom(url, req);
		const entries: Array<Record<string, unknown>> = Array.isArray(req?.entries)
			? req.entries
			: Array.isArray(req?.editsHistoryEntries)
				? req.editsHistoryEntries
				: [];
		const versions: string[] = Array.isArray(req?.editsVersions)
			? req.editsVersions.map(String)
			: [];
		const modTypes: string[] = Array.isArray(req?.modificationTypes)
			? req.modificationTypes.map(String)
			: typeof req?.modificationType === "string"
				? [req.modificationType]
				: [];
		const objectTypeTarget =
			typeof req?.objectTypeRid === "string"
				? req.objectTypeRid
				: typeof req?.objectTypeId === "string"
					? req.objectTypeId
					: undefined;

		const writable = await permittedRows(WRITE);
		let deletedCount = 0;
		for (let i = editLog.length - 1; i >= 0; i--) {
			const row = editLog[i];
			if (!writable(row) || !matchesScope(row, scope)) continue;

			if (entries.length > 0) {
				const hit = entries.some((entry) => {
					if (
						entry.editsVersion !== undefined &&
						String(entry.editsVersion) !== row.entry.editsVersion
					)
						return false;
					if (
						typeof entry.actionRid === "string" &&
						entry.actionRid !== row.entry.actionRid
					)
						return false;
					if (
						typeof entry.modificationType === "string" &&
						entry.modificationType !== modKindOf(row.entry.edit.type)
					)
						return false;
					const obj = (entry.object ?? entry.objectLocator) as
						| ObjectRef
						| undefined;
					if (obj && !sameObject(row.object, obj)) return false;
					return true;
				});
				if (hit) {
					editLog.splice(i, 1);
					deletedCount++;
				}
				continue;
			}

			if (
				versions.length > 0 &&
				!versions.includes(String(row.entry.editsVersion))
			)
				continue;
			if (
				modTypes.length > 0 &&
				!modTypes.includes(modKindOf(row.entry.edit.type))
			)
				continue;
			if (
				objectTypeTarget &&
				!matchesObjectId(row.object.objectTypeRid, objectTypeTarget)
			)
				continue;
			if (
				req?.object &&
				typeof req.object === "object" &&
				!sameObject(row.object, req.object as ObjectRef)
			)
				continue;

			editLog.splice(i, 1);
			deletedCount++;
		}
		return json({ deletedCount });
	}

	return undefined;
};

const svc: Service = {
	name: "editsApi",
	prefix: EDITS_PREFIX,
	handle: (ctx) => handleRest(ctx.path.slice(EDITS_PREFIX.length), ctx),
};

export const actionsEditsHistoryService: Service = {
	name: "actionsEditsHistory",
	prefix: `${ACTIONS_PREFIX}/edits-history`,
	handle: (ctx) => handleRest(ctx.path.slice(ACTIONS_PREFIX.length), ctx),
};

export const actionsExperimentalEditsService: Service = {
	name: "actionsExperimentalEdits",
	prefix: `${ACTIONS_PREFIX}/edits`,
	handle: (ctx) => handleRest(ctx.path.slice(ACTIONS_PREFIX.length), ctx),
};

export default svc;
