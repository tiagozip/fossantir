import { authorize, requireWrite } from "../lib/access";
import { currentUser } from "../lib/current-user";
import { connections, now, resources } from "../lib/store";
import { json, type Service } from "../router";

const prefix = "/api";

type StoredModel = {
	rid: string;
	name: string;
	parentFolderRid: string | null;
	createdAt: string;
	createdBy: string;
	type: "model" | "model-studio";
};

const models = new Map<string, StoredModel>();
const liveDeployments = new Set<string>();

const rid = (kind: string) =>
	`ri.api-gateway.main.${kind}.${crypto.randomUUID()}`;

const notFound = (
	errorName: string,
	parameters: Record<string, unknown> = {},
) =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName,
			errorInstanceId: crypto.randomUUID(),
			parameters,
		},
		{ status: 404 },
	);

const resource = (item: StoredModel) => ({
	rid: item.rid,
	name: item.name,
	type: item.type,
	parentFolderRid: item.parentFolderRid,
	createdAt: item.createdAt,
	createdBy: item.createdBy,
});

const createModel = async (
	body: () => Promise<Record<string, unknown>>,
	type: StoredModel["type"],
) => {
	const input = await body();
	if (typeof input?.parentFolderRid === "string")
		await requireWrite(input.parentFolderRid);
	const stamp = now();
	const item: StoredModel = {
		rid: rid(type),
		name:
			typeof input?.name === "string" && input.name ? input.name : "Untitled",
		parentFolderRid:
			typeof input?.parentFolderRid === "string" ? input.parentFolderRid : null,
		createdAt: stamp,
		createdBy: currentUser().id,
		type,
	};
	models.set(item.rid, item);
	if (item.parentFolderRid) {
		resources.push({
			rid: item.rid,
			name: item.name,
			type: "web-link",
			parent: item.parentFolderRid,
			createdBy: currentUser().id,
			createdAt: stamp,
			updatedAt: stamp,
			description: `${type} created through apiGateway`,
		});
	}
	return json(resource(item));
};

const connectionConfiguration = (connectionRid: string) => {
	const connection = connections.find((item) => item.rid === connectionRid);
	if (!connection) return undefined;
	return {
		connectionRid: connection.rid,
		type: connection.type,
		config: connection.config,
		secretRef: connection.secretRef,
	};
};

const transformValue = (value: unknown): unknown => {
	if (Array.isArray(value)) return value.map(transformValue);
	if (value && typeof value === "object")
		return Object.fromEntries(
			Object.entries(value as Record<string, unknown>).map(([key, item]) => [
				key,
				transformValue(item),
			]),
		);
	return value;
};

const service: Service = {
	name: "api-gateway",
	prefix,
	handle: async ({ path, method, body }) => {
		const rest = path.slice(prefix.length).replace(/\/+$/, "");

		if (method === "POST" && rest === "/v2/models")
			return createModel(body, "model");

		if (method === "POST" && rest === "/v2/models/modelStudios")
			return createModel(body, "model-studio");

		const getModel = rest.match(/^\/v2\/models\/([^/]+)$/);
		if (getModel && method === "GET") {
			const id = decodeURIComponent(getModel[1]);
			const item = models.get(id);
			const user = currentUser();
			const visible =
				item &&
				(user.isAdmin ||
					item.createdBy === user.id ||
					(item.parentFolderRid !== null &&
						(await authorize(item.parentFolderRid)).allowed));
			return visible
				? json(resource(item))
				: notFound("ApiGateway:ModelNotFound", { rid: id });
		}

		const connection = rest.match(
			/^\/v2\/connectivity\/connections\/([^/]+)\/getConfiguration$/,
		);
		if (connection && method === "GET") {
			if (!currentUser().isAdmin)
				return json(
					{
						errorCode: "PERMISSION_DENIED",
						errorName: "Default:PermissionDenied",
						errorInstanceId: crypto.randomUUID(),
						parameters: {},
					},
					{ status: 403 },
				);
			const connectionRid = decodeURIComponent(connection[1]);
			const configuration = connectionConfiguration(connectionRid);
			if (!configuration)
				return notFound("ApiGateway:ConnectionNotFound", {
					rid: connectionRid,
				});
			return json(configuration);
		}

		const transform = rest.match(
			/^\/v2\/models\/liveDeployments\/([^/]+)\/transformJson$/,
		);
		if (transform && method === "POST") {
			const liveDeploymentRid = decodeURIComponent(transform[1]);
			liveDeployments.add(liveDeploymentRid);
			const input = await body();
			return json({
				output: transformValue(input?.input ?? input),
				liveDeploymentRid,
				status: "SUCCEEDED",
			});
		}

		if (rest === "/v2/models/liveDeployments" && method === "GET")
			return json({
				values: [...liveDeployments].map((liveDeploymentRid) => ({
					liveDeploymentRid,
					status: "AVAILABLE",
				})),
				nextPageToken: null,
			});

		return undefined;
	},
};

export default service;
