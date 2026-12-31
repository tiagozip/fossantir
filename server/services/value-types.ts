import { assertAccess, authorize, READ, WRITE } from "../lib/access";
import {
	batchCreateValueTypes,
	batchGetValueTypes,
	createValueType,
	createVersion,
	deleteValueType,
	getValueType,
	getValueTypesInScope,
	getValueTypeVersions,
	findValueType,
	namespaceOf,
	requestedNamespace,
	updateValueType,
	valueTypeNamespaces,
	ValueTypeError,
} from "../lib/value-types";
import { json, type Service } from "../router";

const PREFIX = "/ontology-metadata/api/type-registry/value-types";

const fail = (error: unknown) => {
	if (!(error instanceof ValueTypeError)) throw error;
	return json(
		{
			errorCode: error.errorCode,
			errorName: error.errorName,
			errorInstanceId: crypto.randomUUID(),
			parameters: error.parameters,
		},
		{ status: error.status },
	);
};

const empty = () => new Response(null, { status: 204 });

const guard = async (rid: string, operation: string) => {
	const found = findValueType(rid);
	if (found) await assertAccess(namespaceOf(found), operation);
};

const readableNamespaces = async () => {
	const allowed = new Set<string>();
	for (const namespace of valueTypeNamespaces())
		if ((await authorize(namespace, READ)).allowed) allowed.add(namespace);
	return (namespace: string) => allowed.has(namespace);
};

const guardCreate = async (request: unknown) => {
	const item = request as { permissioningRid?: unknown; valueTypes?: unknown[] } | null;
	const items = Array.isArray(item?.valueTypes) ? item.valueTypes : [request];
	for (const entry of items)
		await assertAccess(requestedNamespace((entry ?? {}) as Record<string, unknown>), WRITE);
};

export const valueTypesService: Service = {
	name: "value-types",
	prefix: PREFIX,
	handle: async ({ path, method, body }) => {
		const rest = path.slice(PREFIX.length);
		try {
			if (method === "POST" && rest === "") {
				const request = await body();
				await guardCreate(request);
				return json(createValueType(request));
			}
			if (method === "POST" && rest === "/batch-get-value-types")
				return json(batchGetValueTypes(await body(), await readableNamespaces()));
			if (method === "POST" && rest === "/get-value-types-in-scope")
				return json(getValueTypesInScope(await body(), await readableNamespaces()));
			if (method === "POST" && rest === "/batch-create-value-types") {
				const request = await body();
				await guardCreate(request);
				return json(await batchCreateValueTypes(request));
			}
			const versionV2 = rest.match(/^\/version\/v2\/([^/]+)$/);
			const version = rest.match(/^\/version\/([^/]+)$/);
			const created = versionV2 ?? version;
			if (method === "POST" && created) {
				const rid = decodeURIComponent(created[1]);
				await guard(rid, WRITE);
				return json(await createVersion(rid, await body()));
			}
			const versions = rest.match(/^\/get\/([^/]+)\/versions$/);
			if (method === "POST" && versions) {
				const rid = decodeURIComponent(versions[1]);
				await guard(rid, READ);
				return json(getValueTypeVersions(rid, (await body()) ?? {}));
			}
			const get = rest.match(/^\/get\/([^/]+)$/);
			if (method === "POST" && get) {
				const rid = decodeURIComponent(get[1]);
				await guard(rid, READ);
				return json(getValueType(rid, (await body())?.versionId));
			}
			const single = rest.match(/^\/([^/]+)$/);
			if (method === "PUT" && single) {
				const rid = decodeURIComponent(single[1]);
				await guard(rid, WRITE);
				updateValueType(rid, (await body()) ?? {});
				return empty();
			}
			if (method === "DELETE" && single) {
				const rid = decodeURIComponent(single[1]);
				await guard(rid, WRITE);
				await deleteValueType(rid);
				return empty();
			}
		} catch (error) {
			return fail(error);
		}
		return undefined;
	},
};

export default valueTypesService;
