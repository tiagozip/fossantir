import { migrate, pg } from "../db";
import { getProvider } from "../lib/accounts";
import { invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { type Ctx, json, type Service } from "../router";

const prefix = "/control-panel/api/test-login";
const providerId = (rid: string) =>
	rid.replace(/^ri\.multipass\.\.authentication-provider\./, "");
const missing = () => resourceNotFound("Default:NotFound");
const stamp = () => ({ userId: currentUser().id, time: new Date().toISOString() });

export default {
	name: "test-login",
	prefix,
	async handle({ path, method, body }: Ctx) {
		const route = path.slice(prefix.length);
		const provider = route.match(/^\/provider\/([^/]+)(?:\/test\/([^/]+))?$/);
		const realm = route.match(/^\/realm\/([^/]+)\/test\/([^/]+)$/);
		const test = route.match(/^\/test\/([^/]+)(\/function-configuration)?$/);
		if (!provider && !realm && !test) return undefined;
		if (!currentUser().isAdmin) return permissionDenied("Default:PermissionDenied");
		await migrate();
		if (provider) {
			const id = providerId(decodeURIComponent(provider[1]));
			if (!(await getProvider(id))) return missing();
			const testId = provider[2] && decodeURIComponent(provider[2]);
			if (!testId && method === "GET") {
				const rows = await pg`select test_id, value from test_logins where provider_id = ${id} order by test_id`;
				return json(Object.fromEntries(rows.map((row) => [row.test_id, row.value])));
			}
			if (!testId && method === "POST") {
				const input = await body();
				if (typeof input?.name !== "string" || !input.name.trim())
					return invalidArgument("Default:InvalidArgument", { field: "name" });
				const testId = crypto.randomUUID();
				const value = { name: input.name.trim(), attributes: {}, createdAt: stamp() };
				await pg`insert into test_logins (test_id, provider_id, realm, value) values (${testId}, ${id}, 'fossantir', ${value})`;
				return json({ testId });
			}
			if (testId && method === "DELETE") {
				const rows = await pg`delete from test_logins where test_id = ${testId} and provider_id = ${id} returning test_id`;
				return rows.length ? new Response(null, { status: 204 }) : missing();
			}
			if (testId && method === "GET") {
				const [row] = await pg`select value from test_logins where test_id = ${testId} and provider_id = ${id}`;
				return row ? json(row.value) : missing();
			}
			return undefined;
		}
		if (realm && method === "GET") {
			const [row] = await pg`select value from test_logins where test_id = ${decodeURIComponent(realm[2])} and realm = ${decodeURIComponent(realm[1])}`;
			return row ? json(row.value) : missing();
		}
		if (!test) return undefined;
		const testId = decodeURIComponent(test[1]);
		if (!test[2] && method === "PUT") {
			const input = await body();
			if (!input || typeof input !== "object" || Array.isArray(input))
				return invalidArgument("Default:InvalidArgument");
			const patch = Object.fromEntries(
				["name", "attributes", "result", "functionUserManagerConfiguration"]
					.filter((key) => input[key] !== undefined)
					.map((key) => [key, input[key]]),
			);
			if (patch.name !== undefined && (typeof patch.name !== "string" || !patch.name.trim()))
				return invalidArgument("Default:InvalidArgument", { field: "name" });
			const value = { ...patch, updatedAt: stamp() };
			const rows = await pg`update test_logins set value = value || ${value}::jsonb where test_id = ${testId} returning test_id`;
			return rows.length ? new Response(null, { status: 204 }) : missing();
		}
		if (test[2] && method === "GET") {
			const [row] = await pg`select value, provider_id from test_logins where test_id = ${testId}`;
			if (!row) return missing();
			const provider = await getProvider(row.provider_id);
			const config = provider?.config as Record<string, unknown> | undefined;
			return json(row.value.functionUserManagerConfiguration ?? config?.functionUserManagerConfiguration ?? null);
		}
		return undefined;
	},
} satisfies Service;
