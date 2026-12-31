import { kvGet, migrate, pg } from "../db";
import { permissionDenied } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";

const prefix = "/control-panel/api/host-settings/enrollments";
const namespace = "control-panel:host-settings";
const keyOf = (enrollment: string, host: string) => `${encodeURIComponent(enrollment)}:${encodeURIComponent(host.toLowerCase())}`;

export default {
	name: "enrollment-host-settings",
	prefix,
	async handle({ path, method, body }) {
		const match = /^\/control-panel\/api\/host-settings\/enrollments\/([^/]+)\/hosts\/([^/]+)$/.exec(path);
		if (!match) return undefined;
		const enrollmentRid = decodeURIComponent(match[1]);
		const host = decodeURIComponent(match[2]).toLowerCase();
		const key = keyOf(enrollmentRid, host);
		if (method === "GET") return json((await kvGet(namespace, key)) ?? null);
		if ((method === "PUT" || method === "DELETE") && !currentUser().isAdmin) return permissionDenied();
		if (method === "DELETE") {
			await migrate();
			await pg`delete from kv where namespace = ${namespace} and key = ${key}`;
			return new Response(null, { status: 204 });
		}
		if (method !== "PUT") return undefined;
		const settings = await body();
		await migrate();
		await pg`insert into kv (namespace, key, value) values (${namespace}, ${key}, ${settings}) on conflict (namespace, key) do update set value = excluded.value, updated_at = now()`;
		return new Response(null, { status: 204 });
	},
} satisfies Service;
