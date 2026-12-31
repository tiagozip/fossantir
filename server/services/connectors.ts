import type { ConnectorKindId } from "../lib/connectors";
import {
	connectorView,
	createConnector,
	deleteConnector,
	getConnector,
	InvalidConnectorConfig,
	kindView,
	listConnectors,
	listKinds,
	sync,
} from "../lib/connectors";
import { putCredential } from "../lib/credentials";
import { currentUser } from "../lib/current-user";
import { checkRateLimit } from "../lib/rate-limit";
import { json, type Service } from "../router";

const PREFIX = "/fossantir/api/connectors";

const svc: Service = {
	name: "connectors",
	prefix: PREFIX,
	handle: async ({ req, path, method, body }) => {
		if (!currentUser().isAdmin)
			return json({ error: "only admins can call this api" }, { status: 403 });
		const rest = path.slice(PREFIX.length);

		if (rest === "/kinds" && method === "GET")
			return json(listKinds().map(kindView));

		if (rest === "/credentials" && method === "POST") {
			const limited = checkRateLimit("pgWrite", req);
			if (limited) return limited;
			const input = (await body()) as {
				id?: string;
				name?: string;
				secret?: string;
				value?: string;
			};
			const secret = String(input?.secret ?? input?.value ?? "").trim();
			if (!secret)
				return json({ error: "secret is required" }, { status: 400 });
			const id =
				String(input?.id ?? input?.name ?? "")
					.trim()
					.replace(/[^A-Za-z0-9_.:-]+/g, "-") || crypto.randomUUID();
			await putCredential("connector", id, secret);
			return json({ id, secretRef: `cred:connector/${id}` }, { status: 201 });
		}

		if ((rest === "" || rest === "/") && method === "GET")
			return json(listConnectors().map(connectorView));

		if ((rest === "" || rest === "/") && method === "POST") {
			const limited = checkRateLimit("pgWrite", req);
			if (limited) return limited;
			const input = (await body()) as {
				name?: string;
				kind?: string;
				config?: Record<string, unknown>;
			};
			if (!input?.name || !input?.kind)
				return json({ error: "name and kind are required" }, { status: 400 });
			const connector = (() => {
				try {
					return createConnector({
						name: input.name as string,
						kind: input.kind as ConnectorKindId,
						config: input.config,
					});
				} catch (e) {
					if (e instanceof InvalidConnectorConfig) return e;
					throw e;
				}
			})();
			if (connector instanceof InvalidConnectorConfig)
				return json({ error: connector.message }, { status: 400 });
			if (!connector)
				return json(
					{ error: `unknown connector kind: ${input.kind}` },
					{ status: 400 },
				);
			return json(connectorView(connector), { status: 201 });
		}

		const syncMatch = rest.match(/^\/([^/]+)\/sync$/);
		if (syncMatch && method === "POST") {
			const limited = checkRateLimit(
				"external",
				req,
				"rate limit exceeded on connector sync",
			);
			if (limited) return limited;
			const connector = getConnector(syncMatch[1]);
			if (!connector)
				return json({ error: "connector not found" }, { status: 404 });
			try {
				const result = await sync(connector);
				return json({ connector: connectorView(connector), result });
			} catch (e) {
				return json(
					{ error: (e as Error).message, connector: connectorView(connector) },
					{ status: 502 },
				);
			}
		}

		const idMatch = rest.match(/^\/([^/]+)$/);
		if (idMatch) {
			const id = idMatch[1];
			if (method === "GET") {
				const connector = getConnector(id);
				if (!connector)
					return json({ error: "connector not found" }, { status: 404 });
				return json(connectorView(connector));
			}
			if (method === "DELETE") {
				const existed = deleteConnector(id);
				return json({ deleted: existed });
			}
		}

		return undefined;
	},
};

export default svc;
