import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";
import { approvalScopes, consentRequests, grants, revokeClientAccess, saveConsentRequests, saveGrants } from "./multipass-oauth2";
import { findInboundClient } from "./third-party-applications";

const clientView = (clientId: string) => {
	const client = findInboundClient(clientId);
	return client ? { clientId, displayName: client.displayName ?? client.name ?? clientId, redirectUris: client.redirectUris ?? [], grantTypes: client.grantTypes ?? [] } : undefined;
};
const notFound = () => json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound" }, { status: 404 });

export default {
	name: "multipass-consent",
	prefix: "/multipass/api/consent",
	async handle({ path, method, body }) {
		const rest = path.slice("/multipass/api/consent".length);
		const userId = currentUser().id;
		if (!rest && method === "GET") return json([...grants].flatMap(([key, scopes]) => {
			const client = key.startsWith(`${userId}:`) ? clientView(key.slice(userId.length + 1)) : undefined;
			return client ? [{ client, scopes, grantedScopes: scopes }] : [];
		}));
		const match = rest.match(/^\/requests\/([^/]+)$/);
		if (match && method === "GET") {
			const request = consentRequests.get(decodeURIComponent(match[1]));
			if (!request || request.userId !== userId || request.expiresAt <= Date.now()) return notFound();
			const client = clientView(request.clientId);
			return client ? json({ client, requestedScopes: request.requestedScopes, decision: request.decision }) : notFound();
		}
		if (method !== "POST") return undefined;
		if (!["/approve", "/deny", "/revoke"].includes(rest)) return undefined;
		const payload = (await body()) ?? {};
		if (rest === "/revoke") {
			const clientId = String(payload.clientId ?? "");
			if (!clientView(clientId)) return notFound();
			const removed = grants.delete(`${userId}:${clientId}`);
			await saveGrants();
			await revokeClientAccess(userId, clientId);
			return json(removed);
		}
		const request = consentRequests.get(String(payload.consentRequestId ?? ""));
		if (!request || request.userId !== userId || request.expiresAt <= Date.now() || !clientView(request.clientId)) return notFound();
		if (request.decision) return json(false);
		request.decision = rest === "/approve" ? "APPROVED" : "DENIED";
		if (request.decision === "APPROVED") {
			grants.set(`${userId}:${request.clientId}`, [...new Set([...(grants.get(`${userId}:${request.clientId}`) ?? []), ...approvalScopes(request.requestedScopes)])]);
			await saveGrants();
		}
		await saveConsentRequests();
		return json(true);
	},
} satisfies Service;
