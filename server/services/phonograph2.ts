import { kvGet, kvSet } from "../db";
import { authorize, readabilityFor, requireWrite, WRITE } from "../lib/access";
import { resourceNotFound } from "../lib/conjure";
import { countRecords, pageRecords, recordsOf } from "../lib/dataset-records";
import { linkTypeDefs, resources, txnsOf } from "../lib/store";
import { json, type Service } from "../router";
import { writebackDatasets } from "./objects-writeback";
import { handleStorage } from "./_phonograph2-storage";
import objectService, {
	cast,
	handleObjectPermission,
	objectTypes,
	toObject,
} from "./phonograph2-objects";

const base = "/phonograph2/api";

const svc: Service = {
	name: "phonograph2",
	prefix: base,
	handle: async (ctx) => {
		const { path, method, body, url } = ctx;
		const rest = path.slice(base.length) || "/";
		const noContent = () => new Response(null, { status: 204 });

		if (rest.startsWith("/storage/")) {
			const stored = await handleStorage(ctx, rest);
			if (stored) return stored;
		}
		if (rest.startsWith("/storage/load/") || rest === "/search") {
			const response = await objectService.handle({
				...ctx,
				path: `${base}/objects${rest}`,
			});
			if (response) {
				if (!response.ok || !rest.startsWith("/storage/load/objectTypes/"))
					return response;
				const page = await response.json();
				return json({ ...page, pagingToken: page.nextPageToken ?? null });
			}
		}
		const canRead = await readabilityFor();
		const allTypes = objectTypes();
		const types = (
			await Promise.all(
				allTypes.filter((t) => canRead(t.datasetRid)).map(
					async (t) => [t, await countRecords(t.datasetRid)] as const,
				),
			)
		).map(([t, rowCount]) => {
			const r = resources.find((r) => r.rid === t.datasetRid);
			const version = txnsOf(t.datasetRid).filter(
				(t) => t.status === "COMMITTED",
			).length;
			const { id, primaryKey } = t;
			const tableRid = `ri.phonograph2-objects.main.table.${id}`;
			const indexMetadata = {
				baseVersion: version,
				editCount: 0,
				status: "READY",
				indexedAt: r?.updatedAt,
				versionedTableSchema: {
					version,
					tableSchema: {
						primaryKeys: [primaryKey],
						columns: Object.fromEntries(t.fields.map((field) => {
							const type = String(cast(field, "0").type);
							return [field.name, { foundryFieldSchema: field, propertyMapping: { type, ...(type === "string" ? { fields: { raw: { type, index: "not_analyzed" } } } : {}) } }];
						})),
					},
				},
				rowCount,
			};
			return {
				...t,
				id,
				typeRid: `ri.ontology.main.object-type.${id}`,
				tableRid,
				datasetRid: t.datasetRid,
				primaryKey,
				rowCount,
				indexMetadata,
				metadata: {
					objectTypeId: id,
					objectTypeRid: `ri.ontology.main.object-type.${id}`,
					tableRid,
					datasetRid: t.datasetRid,
					branchId: "master",
					primaryKey,
					ontologyVersion: "latest",
					currentIndexMetadata: indexMetadata,
					targetIndexMetadata: indexMetadata,
				},
			};
		});

		const asList = async () => {
			const b = await body();
			return Array.isArray(b) ? (b as string[]) :
				Object.values(b ?? {}).find(Array.isArray) as string[] ?? [];
		};
		const registrations = (await kvGet<Record<string, Record<string, unknown>>>("phonograph2", "registrations")) ?? {};
		const jobs = (await kvGet<Record<string, Record<string, unknown>>>("phonograph2", "reindex-jobs")) ?? {};
		const saveRegistrations = () => kvSet("phonograph2", "registrations", registrations);
		const saveJobs = () => kvSet("phonograph2", "reindex-jobs", jobs);
		const registered = (rid: string) => Object.values(registrations).find((entry) => entry.tableRid === rid && typeof entry.datasetRid === "string" && canRead(entry.datasetRid));
		const tableWrite = async (rid: string) => {
			const t = allTypes.find((item) => `ri.phonograph2-objects.main.table.${item.id}` === rid);
			const entry = Object.values(registrations).find((item) => item.tableRid === rid);
			const datasetRid = t?.datasetRid ?? entry?.datasetRid;
			if (typeof datasetRid === "string") await requireWrite(datasetRid);
		};
		const reindexInfo = (tableRid: string) => {
			const t = types.find((item) => item.tableRid === tableRid);
			if (!t) return null;
			if (jobs[tableRid]) return jobs[tableRid];
			const finishTime = t.indexMetadata.indexedAt ?? null;
			const job = {
				status: "SUCCEEDED",
				finishTime,
			};
			return {
				tableRid,
				status: "READY",
				currentIndexMetadata: t.indexMetadata,
				targetIndexMetadata: t.indexMetadata,
				lastSuccessfulSync: finishTime,
				mostRecentlyStartedReindexJob: job,
				mostRecentSuccessfulReindexJob: job,
				mostRecentJob: null,
				jobs: [],
			};
		};
		const pick = <T>(ids: string[], get: (id: string) => T | undefined) =>
			Object.fromEntries(
				ids.flatMap((id) => {
					const v = get(id);
					return v === undefined ? [] : [[id, v]];
				}),
			);
		const tableSearchEntry = (t: (typeof types)[number]) => ({ tableRid: t.tableRid, datasetRid: t.datasetRid, objectTypeId: t.id, metadata: t.metadata });
		const seg = (prefix: string) =>
			decodeURIComponent(
				rest.slice(rest.indexOf(prefix) + prefix.length).split("/")[0] ?? "",
			);

		if (rest.startsWith("/objects/registry")) {
			const sub = rest.slice("/objects/registry".length);
			const registry = (await kvGet<Record<string, Record<string, unknown>>>("phonograph2", "ontology-registrations")) ?? {};
			const readableId = (id: string) => {
				const known = allTypes.find((item) => item.id === id || `ri.ontology.main.object-type.${item.id}` === id);
				return !known || canRead(known.datasetRid);
			};
			const unregistered = (typeId: string) =>
				[typeId, `ri.ontology.main.object-type.${typeId}`].some((id) => registry[`objectTypes:${id}`]?.deleted);
			const objectMetadata = (id: string) => !readableId(id) || registry[`objectTypes:${id}`]?.deleted ? undefined : registry[`objectTypes:${id}`]?.metadata ?? types.find((item) => item.id === id || item.typeRid === id)?.metadata;
			const storedRelation = (id: string) => {
				const metadata = registry[`relations:${id}`]?.metadata as { fromObjectType?: string; toObjectType?: string } | undefined;
				if (!metadata) return undefined;
				return [metadata.fromObjectType, metadata.toObjectType].every((typeId) => typeof typeId !== "string" || readableId(typeId)) ? metadata : undefined;
			};
			if (method === "POST" && sub === "/bulk/objectTypes/metadata")
				return json(
					pick(
						await asList(),
						objectMetadata,
					),
				);
			if (method === "POST" && sub === "/bulk/objectTypes/usageMetadata")
				return json(
					pick(await asList(), (id) => {
						const t = types.find((x) => x.id === id || x.typeRid === id);
						return t && !unregistered(t.id)
							? {
									objectTypeId: id,
									objectCount: t.rowCount,
									editCount: 0,
									editedProperties: [],
									lastIndexedAt: t.indexMetadata.indexedAt,
								}
							: undefined;
					}),
				);
			const relationMetadata = (id: string) => {
				const definition = linkTypeDefs.find((item) => item.id === id || `ri.ontology.main.link-type.${item.id}` === id);
				if (definition && ![definition.fromObjectType, definition.toObjectType].every((typeId) => types.some((item) => item.id === typeId))) return undefined;
				return definition ? { relationId: definition.id, relationRid: `ri.ontology.main.link-type.${definition.id}`, fromObjectType: definition.fromObjectType, toObjectType: definition.toObjectType, fromKey: definition.fromKey, toKey: definition.toKey } : undefined;
			};
			if (method === "POST" && sub === "/bulk/relations/metadata")
				return json(pick(await asList(), storedRelation));
			if (method === "POST" && sub === "/bulk/relations/usageMetadata") {
				const usage: Record<string, unknown> = {};
				for (const id of await asList()) {
					const entry = registry[`relations:${id}`];
					const metadata = storedRelation(id) as ReturnType<typeof relationMetadata>;
					if (!metadata) continue;
					const from = types.find((item) => item.id === metadata.fromObjectType);
					const to = types.find((item) => item.id === metadata.toObjectType);
					if (!from || !to) continue;
					const counts = new Map<string, number>();
					for (const row of await recordsOf(from.datasetRid)) {
						const key = row[metadata.fromKey];
						if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
					}
					const linkCount = (await recordsOf(to.datasetRid)).reduce((total, row) => total + (counts.get(row[metadata.toKey]) ?? 0), 0);
					usage[id] = { relationId: metadata.relationId, linkCount, registrationVersion: entry.version };
				}
				return json(usage);
			}
			const mutation = /^\/(objectTypes|relations)\/([^/]+)(\/update)?$/.exec(sub);
			if (mutation && (method === "POST" || method === "DELETE")) {
				const kind = mutation[1];
				const id = decodeURIComponent(mutation[2]);
				const key = `${kind}:${id}`;
				if (kind === "relations") {
					const definition = linkTypeDefs.find((item) => item.id === id || `ri.ontology.main.link-type.${item.id}` === id);
					for (const typeId of definition ? [definition.fromObjectType, definition.toObjectType] : []) {
						const linked = allTypes.find((item) => item.id === typeId);
						if (linked) await requireWrite(linked.datasetRid);
					}
				}
				if (method === "DELETE") {
					registry[key] = { deleted: true };
					await kvSet("phonograph2", "ontology-registrations", registry);
					return noContent();
				}
				const metadata = kind === "objectTypes" ? types.find((item) => item.id === id || item.typeRid === id)?.metadata : relationMetadata(id);
				if (!metadata) return resourceNotFound(kind === "objectTypes" ? "Phonograph2:ObjectTypeNotFound" : "Default:NotFound", { id });
				const previous = registry[key];
				registry[key] = { metadata, version: Number(previous?.version ?? 0) + 1, objectStorageAwareness: url.searchParams.get("objectStorageAwareness"), reportUsage: url.searchParams.get("reportUsage") === "true" };
				await kvSet("phonograph2", "ontology-registrations", registry);
				return json(metadata);
			}
			if (method === "POST" && sub === "/bulk/datasets") {
				const request = (await body()) as { datasetRidAndBranchIds?: Array<{ datasetRid?: string; branchId?: string }> } | undefined;
				const requested = Array.isArray(request?.datasetRidAndBranchIds) ? request.datasetRidAndBranchIds : [];
				return json({
					ontologyEntityIds: requested.map((item) => {
						const t = types.find((x) => x.datasetRid === item?.datasetRid && (item.branchId ?? "master") === x.metadata.branchId);
						return t && !unregistered(t.id) ? { type: "objectTypeId", objectTypeId: t.id } : null;
					}),
				});
			}
			if (method === "GET" && sub === "/ontology/all")
				return json({
					partialObjectTypeVersions: Object.fromEntries(
						types.filter((t) => !unregistered(t.id)).map((t) => [
							t.id,
							{
								objectTypeId: t.id,
								objectTypeRid: t.typeRid,
								ontologyVersion: "latest",
							},
						]),
					),
				});
			if (method === "GET" && sub.startsWith("/objectTypes/")) {
				const metadata = objectMetadata(seg("/objectTypes/"));
				return metadata ? json(metadata) : noContent();
			}
			if (method === "GET" && sub.startsWith("/relations/")) {
				const metadata = storedRelation(seg("/relations/"));
				return metadata ? json(metadata) : noContent();
			}
			if (method === "POST" && sub.startsWith("/objectTypes/")) {
				const t = types.find(
					(x) =>
						x.id === seg("/objectTypes/") || x.typeRid === seg("/objectTypes/"),
				);
				return t ? json(t.metadata) : noContent();
			}
			if (method === "POST" || method === "DELETE") return noContent();
			return undefined;
		}

		if (method === "POST" && rest === "/search/tables") {
			const request = (await body()) ?? {};
			if (Array.isArray(request.tableRids)) {
				const validFilter = (filter: any): boolean => {
					if (!filter) return true;
					if (filter.type === "terms") return typeof filter.terms?.field === "string" && Array.isArray(filter.terms?.terms);
					if (filter.type === "and" || filter.type === "or") return Array.isArray(filter[filter.type]) && filter[filter.type].every(validFilter);
					if (filter.type === "not") return !!filter.not && validFilter(filter.not);
					return false;
				};
				if (!validFilter(request.filter)) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
				const matches = (row: Record<string, string>, filter: any): boolean => {
					if (!filter) return true;
					if (filter.type === "terms") return filter.terms.terms.some((term: unknown) => String(term) === row[filter.terms.field]);
					if (filter.type === "and") return filter.and.every((part: unknown) => matches(row, part));
					if (filter.type === "or") return filter.or.some((part: unknown) => matches(row, part));
					return !matches(row, filter.not);
				};
				const hits = (await Promise.all(types.filter((t) => request.tableRids.includes(t.tableRid)).map(async (t) =>
					(await recordsOf(t.datasetRid)).filter((row) => matches(row, request.filter)).map((row) => ({ tableRid: t.tableRid, row: { primaryKey: row } })),
				))).flat();
				const read = types.filter((t) => request.tableRids.includes(t.tableRid)).map((t) => [t.tableRid, new Date().toISOString()]);
				if (read.length) await kvSet("phonograph2", "table-reads", { ...(await kvGet<Record<string, string>>("phonograph2", "table-reads")), ...Object.fromEntries(read) });
				const offset = Math.max(0, Number(url.searchParams.get("pagingToken")) || 0);
				const size = Math.min(10000, Math.max(1, Number(url.searchParams.get("pageSize")) || 100));
				return json({ hits: hits.slice(offset, offset + size), pagingToken: offset + size < hits.length ? String(offset + size) : null, totalResults: hits.length });
			}
			const term = String(request.query ?? request.searchTerm ?? request.text ?? "").toLowerCase();
			const matching = types.filter((t) => !term || `${t.id} ${t.datasetRid} ${t.tableRid}`.toLowerCase().includes(term));
			const offset = Math.max(0, Number(url.searchParams.get("pagingToken")) || 0);
			const size = Math.min(500, Math.max(1, Number(url.searchParams.get("pageSize")) || 100));
			return json({ results: matching.slice(offset, offset + size).map((t) => tableSearchEntry(t)),
				pagingToken: offset + size < matching.length ? String(offset + size) : null, totalResults: matching.length });
		}
		if (rest.startsWith("/reindexJob")) {
			const sub = rest.slice("/reindexJob".length);
			if (method === "GET" && sub.startsWith("/tables/")) {
				const info = reindexInfo(seg("/tables/"));
				return info ? json(info) : noContent();
			}
			if (method === "POST" && sub === "/bulk/tables") {
				return json(
					pick(await asList(), (rid) => reindexInfo(rid) ?? undefined),
				);
			}
			if (method === "POST" && sub === "/bulk/manage/tables") {
				const rids = await asList();
				const managed = await Promise.all(rids.map(async (rid) => {
					const info = reindexInfo(rid);
					const datasetRid = types.find((item) => item.tableRid === rid)?.datasetRid;
					if (!info || !datasetRid) return [];
					return [[rid, { ...info, canManage: (await authorize(datasetRid, WRITE)).allowed }] as const];
				}));
				return json({ reindexJobManagementInformationByTableRid: Object.fromEntries(managed.flat()) });
			}
			if (method === "POST" && sub.startsWith("/tables/")) {
				const rid = seg("/tables/");
				const info = reindexInfo(rid);
				if (!info) return noContent();
				await tableWrite(rid);
				const request = sub.endsWith("/manage") ? (await body()) ?? {} : {};
				const job = { status: "SUCCEEDED", finishTime: new Date().toISOString() };
				jobs[rid] = sub.endsWith("/manage")
					? { ...info, ...request, reindexJobsAreTriggeredAutomatically: request.enableSchedule ?? info.reindexJobsAreTriggeredAutomatically }
					: { ...info, status: "READY", mostRecentJob: job, mostRecentlyStartedReindexJob: job, mostRecentSuccessfulReindexJob: job };
				await saveJobs();
				return json(jobs[rid]);
			}
			if (method === "DELETE" && sub.startsWith("/tables/")) {
				const rid = seg("/tables/");
				if (!reindexInfo(rid)) return noContent();
				await tableWrite(rid);
				jobs[rid] = { ...reindexInfo(rid), status: "READY", mostRecentJob: { status: "ABORTED" } };
				await saveJobs();
				return noContent();
			}
			return undefined;
		}

		if (rest.startsWith("/registry")) {
			const sub = rest.slice("/registry".length);
			const byTable = (rid: string) => types.find((t) => t.tableRid === rid);
			const registrationOptions = (request: Record<string, unknown>) => ({
				...request,
				...(Object.hasOwn(request, "writebackDatasetRid") ? { writebackDataset: typeof request.writebackDatasetRid === "string" ? { datasetRid: request.writebackDatasetRid } : null } : {}),
			});
			const indexOf = (t: (typeof types)[number], entry?: Record<string, unknown>) => {
				const { versionedTableSchema: schema } = t.indexMetadata;
				const overrides = (entry?.columnOverrides ?? {}) as Record<string, { propertyMapping?: Record<string, unknown> }>;
				return {
					...t.indexMetadata,
					versionedTableSchema: {
						...schema,
						tableSchema: {
							primaryKeys: Array.isArray(entry?.primaryKeys) ? entry.primaryKeys : schema.tableSchema.primaryKeys,
							columns: Object.fromEntries(Object.entries(schema.tableSchema.columns).map(([name, column]) => [name, { ...column, propertyMapping: overrides[name]?.propertyMapping ?? column.propertyMapping }])),
						},
					},
				};
			};
			const tableMeta = (t: (typeof types)[number], entry?: Record<string, unknown>) => ({
				tableRid: t.tableRid,
				datasetRid: t.datasetRid,
				branchId: "master",
				objectTypeId: t.id,
				status: "READY",
				...entry,
				currentIndexMetadata: indexOf(t, entry),
				targetIndexMetadata: indexOf(t, entry),
			});
			if (method === "POST" && sub === "/bulk/tables/metadata")
				return json(
					pick(await asList(), (rid) => {
						const t = byTable(rid);
						return t ? tableMeta(t, registered(rid)) : undefined;
					}),
				);
			if (method === "POST" && sub === "/bulk/tables/stalenessMetadata")
				return json({
					tableStalenessMetadatas: pick(await asList(), (rid) => {
						const t = byTable(rid);
						return t
							? {
									editCount: t.indexMetadata.editCount,
									baseVersion: t.indexMetadata.baseVersion,
								}
							: undefined;
					}),
				});
			if (method === "POST" && sub === "/bulk/tables/usageMetadata") {
				const lastReads = (await kvGet<Record<string, string>>("phonograph2", "table-reads")) ?? {};
				return json(
					pick(await asList(), (rid) => {
						const t = byTable(rid);
						return t
							? {
									tableRid: rid,
									rowCount: t.rowCount,
									editCount: 0,
									editedProperties: [],
									lastRead: lastReads[rid] ?? t.indexMetadata.indexedAt,
								}
							: undefined;
					}),
				);
			}
			if (method === "POST" && sub === "/bulk/datasets") {
				const raw = await body();
				const entries = Array.isArray(raw) ? raw : [];
				if (
					entries.some(
						(item) => item && typeof item === "object" && "datasetRid" in item,
					)
				) {
					return json(
						entries.flatMap((item) => {
							const datasetRid = (item as { datasetRid?: string }).datasetRid;
							const branchId =
								(item as { branchId?: string }).branchId ?? "master";
							const t = types.find((x) => x.datasetRid === datasetRid);
							const entry = registrations[`${datasetRid}/${branchId}`];
							return entry ? [{ datasetRid, branchId, tableRid: entry.tableRid }] :
								t && branchId === "master" ? [{ datasetRid: t.datasetRid, branchId, tableRid: t.tableRid }] : [];
						}),
					);
				}
				return json(
					pick(
						entries.filter((x): x is string => typeof x === "string"),
						(rid) => {
							const t = types.find((x) => x.datasetRid === rid);
							return registrations[`${rid}/master`]?.tableRid ?? t?.tableRid;
						},
					),
				);
			}
			if (sub.startsWith("/tables/")) {
				const rid = seg("/tables/");
				const t = byTable(rid);
				const entry = registered(rid);
				if (method === "GET") {
					if (sub.endsWith("/targetIndexMetadata")) return t ? json(indexOf(t, entry)) : noContent();
					return entry || t ? json(t ? tableMeta(t, entry) : entry) : noContent();
				}
				if (method === "DELETE" && sub === `/tables/${encodeURIComponent(rid)}`) {
					if (!entry && !t) return resourceNotFound("Default:NotFound", { tableRid: rid });
					await tableWrite(rid);
					for (const [key, value] of Object.entries(registrations)) if (value.tableRid === rid) delete registrations[key];
					await saveRegistrations();
					return noContent();
				}
				if (method === "POST" && /^\/tables\/[^/]+(?:\/(?:deindex|writebackDataset))?$/.test(sub)) {
					if (!entry && !t) return resourceNotFound("Default:NotFound", { tableRid: rid });
					await tableWrite(rid);
					const request = (await body()) ?? {};
					const key = `${entry?.datasetRid ?? t?.datasetRid}/${entry?.branchId ?? "master"}`;
					registrations[key] = { ...(t ? tableMeta(t) : {}), ...entry,
						...(sub.endsWith("/writebackDataset") ? { writebackDataset: typeof request === "string" ? { datasetRid: request } : request } :
							sub.endsWith("/deindex") ? { deindexed: true } : registrationOptions(request)),
						tableRid: rid, datasetRid: entry?.datasetRid ?? t?.datasetRid, branchId: entry?.branchId ?? "master" }; 
					await saveRegistrations();
					return json(registrations[key]);
				}
			}
			if (sub.startsWith("/datasets/")) {
				const datasetRid = seg("/datasets/");
				const branchId = decodeURIComponent(sub.match(/\/branches\/([^/]+)/)?.[1] ?? "master");
				const key = `${datasetRid}/${branchId}`;
				const t = types.find((x) => x.datasetRid === datasetRid);
				if (method === "GET") {
					if (sub.endsWith("/writebackDataset")) return json(registrations[key]?.writebackDataset ?? null);
					return registrations[key] ? json(registrations[key].tableRid) :
						t && branchId === "master" ? json(t.tableRid) : noContent();
				}
				if (method === "POST" && /^\/datasets\/[^/]+\/branches\/[^/]+(?:\/register)?$/.test(sub)) {
					if (!t) return resourceNotFound("Default:NotFound", { datasetRid });
					const request = (await body()) ?? {};
					registrations[key] = { ...tableMeta(t), ...registrations[key], ...registrationOptions(request),
						datasetRid, branchId, tableRid: registrations[key]?.tableRid ?? t.tableRid };
					await saveRegistrations();
					return json(registrations[key]);
				}
			}
			return undefined;
		}

		if (rest.startsWith("/storage")) {
			const sub = rest.slice("/storage".length);
			if (method === "POST" && sub.startsWith("/load/")) return json([]);
			if (method === "GET" && sub.startsWith("/edits/"))
				return json({ events: [], nextPageToken: null });
			if (method === "POST" && sub.startsWith("/edits/")) return noContent();
			return undefined;
		}

		if (rest.startsWith("/objects/permission")) {
			const sub = rest.slice("/objects/permission".length);
			return handleObjectPermission(sub, await body());
		}

		if (rest.startsWith("/writeback")) {
			const delegated = await writebackDatasets.handle({
				...ctx,
				path: `/objects-writeback/api${rest}`,
			});
			if (delegated) return delegated;
			return noContent();
		}

		if (rest.startsWith("/scroll")) {
			const b = method === "GET" ? {} : ((await body()) ?? {});
			const typeIdFromPath = rest.split("/")[2];
			const objectTypeId = b.objectTypeId || typeIdFromPath;
			const t = types.find(
				(x) => x.id === objectTypeId || x.typeRid === objectTypeId,
			);
			if (!t)
				return json({ objects: [], nextPageToken: null, totalObjects: 0 });
			const offset = Math.max(
				0,
				Math.floor(
					Number(
						b.pageToken ??
							b.nextPageToken ??
							b.pagingToken ??
							url.searchParams.get("pageToken") ??
							url.searchParams.get("nextPageToken") ??
							url.searchParams.get("pagingToken"),
					) || 0,
				),
			);
			const limit = Math.min(
				1000,
				Math.max(
					1,
					Math.floor(Number(b.pageSize ?? url.searchParams.get("pageSize"))) ||
						1000,
				),
			);
			const objects = (
				await pageRecords(t.datasetRid, {
					offset,
					size: limit,
					key: t.primaryKey,
				})
			).map((row) => toObject(t, row));
			return json({
				objects,
				totalObjects: t.rowCount,
				nextPageToken:
					offset + limit < t.rowCount ? String(offset + limit) : null,
			});
		}

		return undefined;
	},
};

export default svc;
