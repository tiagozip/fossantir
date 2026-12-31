import {
	introspect,
	mysqlKind,
	readCursor,
	resetCursor,
	resolveSqlConfig,
	type SqlDialect,
	sqliteKind,
	testConnection,
} from "../lib/connector-sql";
import { registerKind } from "../lib/connectors";
import { currentUser } from "../lib/current-user";
import { checkRateLimit } from "../lib/rate-limit";
import { json, type Service } from "../router";

registerKind(sqliteKind);
registerKind(mysqlKind);

const PREFIX = "/fossantir/api/connectors/sql";

const svc: Service = {
	name: "connector-kind-sql",
	prefix: PREFIX,
	handle: async ({ req, path, method, body }) => {
		const action = path.slice(PREFIX.length).match(/^\/(test|tables|cursor)$/)?.[1];
		if (!action) return undefined;
		if (method !== (action === "cursor" ? "DELETE" : "POST")) return undefined;
		if (!currentUser().isAdmin)
			return json({ error: "only admins can call this api" }, { status: 403 });
		const limited = checkRateLimit("external", req);
		if (limited) return limited;
		const input = (await body()) as {
			kind?: string;
			config?: Record<string, unknown>;
		};
		const dialect = input?.kind as SqlDialect;
		if (dialect !== "sqlite" && dialect !== "mysql")
			return json({ error: "kind must be sqlite or mysql" }, { status: 400 });
		try {
			const config = resolveSqlConfig(input.config ?? {});
			if (action === "test") return json(await testConnection(dialect, config));
			if (action === "tables")
				return json({ tables: await introspect(dialect, config) });
			await resetCursor(dialect, config);
			const { cursor } = await readCursor(dialect, config);
			return json({ reset: true, cursor });
		} catch (e) {
			return json({ error: (e as Error).message }, { status: 400 });
		}
	},
};

export default svc;
