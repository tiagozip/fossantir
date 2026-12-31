import {
	adminOperations,
	allOperations,
	hasRequestedOperations,
	operationsForResource,
	type PrincipalInfo,
	refreshCustomRoles,
	resolvePrincipal,
} from "../lib/authz";
import { json, type Service } from "../router";

export { adminOperations, operationsForResource, resolvePrincipal };
export type { PrincipalInfo };

const PREFIX = "/multipass/api/authz";

const isRid = (value: unknown): value is string =>
	typeof value === "string" && value.length > 0;

const ridsFrom = (body: unknown): string[] => {
	if (Array.isArray(body)) return body.filter(isRid);
	const payload = body as
		| { resources?: unknown; requests?: Array<{ resource?: unknown }> }
		| undefined;
	if (Array.isArray(payload?.resources)) return payload.resources.filter(isRid);
	if (Array.isArray(payload?.requests))
		return payload.requests.map((r) => r?.resource).filter(isRid);
	return [];
};

const sharedForOtherUsers = async (
	rid: string,
	principal: PrincipalInfo,
	otherUserIds: string[],
	mask: string[],
): Promise<string[]> => {
	let shared = operationsForResource(rid, principal, mask);
	for (const otherId of otherUserIds) {
		const other = await resolvePrincipal(otherId);
		const otherOps = new Set(operationsForResource(rid, other, mask));
		shared = shared.filter((op) => otherOps.has(op));
	}
	return shared;
};

type GatekeeperResource = {
	rid: string;
	parent: string | null;
	markings: string[];
	mandatoryMarkings: string[];
};

const registered = new Map<string, GatekeeperResource>();

const resourceFor = (rid: string): GatekeeperResource =>
	registered.get(rid) ?? {
		rid,
		parent: null,
		markings: [],
		mandatoryMarkings: [],
	};

const register = (entry: unknown) => {
	const raw = entry as
		| {
				rid?: unknown;
				resource?: unknown;
				parent?: unknown;
				markings?: unknown;
				mandatoryMarkings?: unknown;
		  }
		| undefined;
	const rid = isRid(raw?.rid)
		? raw.rid
		: isRid(raw?.resource)
			? raw.resource
			: undefined;
	if (!rid) return;
	const strings = (value: unknown) =>
		Array.isArray(value) ? value.filter(isRid) : [];
	registered.set(rid, {
		rid,
		parent: isRid(raw?.parent) ? raw.parent : null,
		markings: strings(raw?.markings),
		mandatoryMarkings: strings(raw?.mandatoryMarkings),
	});
};

const svc: Service = {
	name: "gatekeeper",
	prefix: PREFIX,
	handle: async ({ url, path, method, body }) => {
		const rest = path.slice(PREFIX.length);
		await refreshCustomRoles();

		if (method === "GET" && rest === "/version")
			return new Response("1.0.0", {
				headers: { "content-type": "text/plain; charset=utf-8" },
			});

		if (method === "POST" && rest === "/batch/operations") {
			const payload = await body();
			const rids = ridsFrom(payload);
			const principal = await resolvePrincipal();
			const requested = url.searchParams.getAll("operations");
			const requests = Array.isArray(
				(
					payload as {
						requests?: Array<{ resource?: unknown; operations?: unknown }>;
					}
				)?.requests,
			)
				? (
						payload as {
							requests: Array<{ resource?: unknown; operations?: unknown }>;
						}
					).requests
				: null;
			if (requests) {
				return json({
					resourceToOperationsMap: Object.fromEntries(
						requests
							.filter((r): r is { resource: string; operations?: unknown } =>
								isRid(r?.resource),
							)
							.map((r) => {
								const reqOps = Array.isArray(r.operations)
									? r.operations.filter(isRid)
									: requested;
								return [
									r.resource,
									operationsForResource(r.resource, principal, reqOps),
								];
							}),
					),
				});
			}
			return json({
				resourceToOperationsMap: Object.fromEntries(
					rids.map((rid) => [
						rid,
						operationsForResource(rid, principal, requested),
					]),
				),
			});
		}

		if (method === "POST" && rest === "/batch/access") {
			const rids = ridsFrom(await body());
			const principal = await resolvePrincipal();
			const requested = url.searchParams.getAll("operations");
			return json(
				Object.fromEntries(
					rids.map((rid) => [
						rid,
						hasRequestedOperations(rid, principal, requested),
					]),
				),
			);
		}

		if (method === "GET" && rest.startsWith("/access/detailed/")) {
			const rid = decodeURIComponent(rest.slice("/access/detailed/".length));
			const principal = await resolvePrincipal();
			const requested = url.searchParams.getAll("operations");
			const targets = requested.length
				? requested
				: principal.isAdmin
					? [...allOperations, ...adminOperations]
					: allOperations;
			const granted = new Set(operationsForResource(rid, principal, targets));
			return json(
				Object.fromEntries(targets.map((op) => [op, granted.has(op)])),
			);
		}

		if (method === "GET" && rest.startsWith("/access/")) {
			const rid = decodeURIComponent(rest.slice("/access/".length));
			const principal = await resolvePrincipal();
			const requested = url.searchParams.getAll("operations");
			return json(hasRequestedOperations(rid, principal, requested));
		}

		if (method === "GET" && rest.startsWith("/operations/")) {
			const rid = decodeURIComponent(rest.slice("/operations/".length));
			const principal = await resolvePrincipal();
			return json(operationsForResource(rid, principal));
		}

		if (method === "POST" && rest === "/batch/getSharedOperations") {
			const payload = (await body()) as {
				resources?: unknown;
				otherUserIds?: unknown;
				operationMask?: unknown;
			};
			const rids = ridsFrom(payload);
			const principal = await resolvePrincipal();
			const otherIds = Array.isArray(payload?.otherUserIds)
				? payload.otherUserIds.filter(isRid)
				: [];
			const mask = Array.isArray(payload?.operationMask)
				? payload.operationMask.filter(isRid)
				: [];
			const entries = await Promise.all(
				rids.map(
					async (rid) =>
						[
							rid,
							await sharedForOtherUsers(rid, principal, otherIds, mask),
						] as const,
				),
			);
			return json(Object.fromEntries(entries));
		}

		if (
			method === "POST" &&
			rest.startsWith("/shared/batch/") &&
			rest.endsWith("/getSharedOperations")
		) {
			const payload = await body();
			const rids = ridsFrom(payload);
			const principal = await resolvePrincipal();
			return json(
				Object.fromEntries(
					rids.map((rid) => [rid, operationsForResource(rid, principal)]),
				),
			);
		}

		if (
			method === "GET" &&
			rest.startsWith("/shared/") &&
			rest.endsWith("/getSharedOperations")
		) {
			const rid = decodeURIComponent(
				rest.slice("/shared/".length, -"/getSharedOperations".length),
			);
			const principal = await resolvePrincipal();
			const otherUserId = url.searchParams.get("otherUserId");
			const mask = url.searchParams.getAll("operationMask");
			return json(
				await sharedForOtherUsers(
					rid,
					principal,
					otherUserId ? [otherUserId] : [],
					mask,
				),
			);
		}

		if (method === "PUT" && rest === "/resources") {
			register(await body());
			return json({});
		}

		if (method === "POST" && rest === "/batch/resources/register") {
			const payload = await body();
			const entries = Array.isArray(payload)
				? payload
				: Array.isArray(payload?.resources)
					? payload.resources
					: [];
			for (const entry of entries) register(entry);
			return json({});
		}

		if (
			method === "POST" &&
			(rest === "/batch/resources" || rest === "/batch/resources/effective")
		) {
			const rids = ridsFrom(await body());
			return json(
				Object.fromEntries(rids.map((rid) => [rid, resourceFor(rid)])),
			);
		}

		const resourcePath = rest.match(/^\/resources\/([^/]+)(\/effective)?$/);
		if (method === "GET" && resourcePath)
			return json(resourceFor(decodeURIComponent(resourcePath[1])));

		if (method === "POST" && rest === "/markings/resources/summaries")
			return json({ markingsSummaries: {} });

		if (method === "POST" && rest === "/markings/markings")
			return json({ markings: {} });

		if (method === "POST" && rest === "/organizations/guests")
			return json({ guests: [] });

		if (method === "GET" && rest === "/change-log") return json([]);

		return undefined;
	},
};

export default svc;
