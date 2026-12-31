import { kvGet, kvSet, migrate } from "../db";
import { assertAccess } from "../lib/access";
import { conjureErrorResponse, invalidArgument, permissionDenied } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { byRid } from "../lib/store";
import { enrollmentRid } from "../lib/workspace-settings-store";
import { json, type Service } from "../router";

type ScanPolicy = { type: "allowUnscanned"; allowUnscanned: Record<string, never> } | { type: "disallowUnscanned"; disallowUnscanned: Record<string, never> };
type Settings = { isEnabled: boolean; containerScanStalenessConfig?: ScanPolicy };
const namespace = "container-governance";
const settings = async (rid: string): Promise<Settings> => (await kvGet<Settings>(namespace, rid)) ?? { isEnabled: false };

export default {
	name: "container-governance",
	prefix: "/artifacts/api/container-governance/containerized-apps",
	async handle({ path, method, url, body }) {
		const route = path.slice(this.prefix.length);
		if (method === "GET" && route === "/status") {
			const rid = url.searchParams.get("compassRid");
			if (!rid) return invalidArgument();
			if (!byRid(rid)) return conjureErrorResponse("NOT_FOUND");
			await assertAccess(rid);
			return json(await settings(enrollmentRid));
		}
		if (route !== "/settings" || (method !== "GET" && method !== "POST")) return undefined;
		const rid = url.searchParams.get("enrollmentRid");
		if (!rid) return invalidArgument();
		if (rid !== enrollmentRid) return conjureErrorResponse("NOT_FOUND");
		if (method === "GET") return json(await settings(rid));
		if (!currentUser().isAdmin) return permissionDenied();
		const request = await body();
		if (typeof request?.isEnabled !== "boolean") return invalidArgument();
		const policy = request.containerScanStalenessConfig?.type;
		if (request.containerScanStalenessConfig != null && policy !== "allowUnscanned" && policy !== "disallowUnscanned") return invalidArgument();
		const scanPolicy: ScanPolicy = policy === "allowUnscanned" ? { type: policy, allowUnscanned: {} } : { type: "disallowUnscanned", disallowUnscanned: {} };
		await migrate();
		await kvSet(namespace, rid, request.isEnabled ? { isEnabled: true, containerScanStalenessConfig: scanPolicy } : { isEnabled: false });
		return new Response(null, { status: 204 });
	},
} satisfies Service;
