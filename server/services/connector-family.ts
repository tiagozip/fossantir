import { getConnector } from "../lib/connectors";
import {
	capabilitiesOf,
	checkConfig,
	ConfigError,
	type FamilyKind,
	familyKind,
	familyKinds,
	preview,
	redact,
	resetState,
	resolveConfig,
	runTest,
	targetOf,
} from "../lib/family/core";
import "../lib/family/kinds";
import { currentUser } from "../lib/current-user";
import { checkRateLimit } from "../lib/rate-limit";
import { pumpToStream } from "../lib/family/kafka";
import { appendKeyed, streamByView } from "../lib/streams";
import { json, type Service } from "../router";

const PREFIX = "/fossantir/api/connectors/family";

const kindView = (kind: FamilyKind) => ({
	id: kind.id,
	name: kind.name,
	description: kind.description,
	category: kind.category,
	capabilities: capabilitiesOf(kind),
	configFields: kind.configFields,
});

const svc: Service = {
	name: "connector-family",
	prefix: PREFIX,
	handle: async ({ req, path, method, body }) => {
		const rest = path.slice(PREFIX.length);
		if (!currentUser().isAdmin)
			return json({ error: "only admins can call this api" }, { status: 403 });
		if (rest === "/kinds" && method === "GET")
			return json(familyKinds().map(kindView));

		const match = rest.match(
			/^\/(?:(connectors)\/)?([^/]+)\/(test|explore|infer|preview|cursor|pump)$/,
		);
		if (!match) return undefined;
		const [, stored, id, action] = match;
		if (method !== (action === "cursor" ? "DELETE" : "POST")) return undefined;
		const limited = checkRateLimit("external", req);
		if (limited) return limited;
		const input = ((await body()) ?? {}) as {
			config?: Record<string, unknown>;
			path?: string;
			target?: Record<string, unknown>;
			limit?: number;
			viewRid?: string;
		};
		try {
			const connector = stored ? getConnector(decodeURIComponent(id)) : undefined;
			if (stored && !connector)
				return json({ error: "connector not found" }, { status: 404 });
			const kind = familyKind(connector ? connector.kind : decodeURIComponent(id));
			if (!kind)
				return json(
					{ error: `no family kind: ${connector?.kind ?? id}` },
					{ status: 404 },
				);
			const config = resolveConfig(kind, connector?.config ?? input.config ?? {});
			if (action === "test") return json(await runTest(kind, config));
			try {
				if (action === "cursor") {
					await resetState(kind, config);
					return json({ reset: true });
				}
				checkConfig(kind, config);
				if (action === "pump") {
					if (kind.id !== "kafka")
						return json({ error: "only kafka can feed a stream" }, { status: 400 });
					const viewRid = String(input.viewRid ?? "");
					if (!viewRid || !streamByView(viewRid))
						return json({ error: "stream not found" }, { status: 404 });
					return json(
						await pumpToStream(
							config,
							viewRid,
							(values) => {
								appendKeyed(viewRid, values);
							},
							Math.min(Number(input.limit ?? 10000), 100000),
						),
					);
				}
				if (action === "explore")
					return json({
						entries: await kind.explore(config, String(input.path ?? "")),
					});
				if (action === "infer")
					return json({
						columns: await kind.infer(config, {
							...targetOf(config),
							...(input.target ?? {}),
						}),
					});
				const rows = await preview(kind, config, Number(input.limit ?? 20));
				return json(rows);
			} catch (e) {
				if (e instanceof ConfigError) throw e;
				return json(
					{ error: redact((e as Error).message, config).slice(0, 500) },
					{ status: 502 },
				);
			}
		} catch (e) {
			return json({ error: (e as Error).message }, { status: 400 });
		}
	},
};

export default svc;
