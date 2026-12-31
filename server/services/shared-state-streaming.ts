import { kvGet, kvSet, migrate, pg } from "../db";
import { invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";

const prefix = "/ai-fde/api/shared-state-streaming";
type RecordValue = Record<string, any>;
const namespace = "shared-state-streaming";
const load = async (key: string) => kvGet<RecordValue>(namespace, key);
const save = async (key: string, value: RecordValue) => { await migrate(); await kvSet(namespace, key, value); };
const entries = async (kind: string) => {
	await migrate();
	return (await pg`select value from kv where namespace = ${namespace} and key like ${`${kind}:%`}`).map((row) => row.value as RecordValue);
};
const artifact = (id: string) => `artifact:${id}`;
const presentation = (id: string) => `presentation:${id}`;
const user = (id: string) => `user:${id}`;
const idOf = (body: RecordValue, key: string) => typeof body[key] === "string" ? body[key] : "";
const userIdOf = (value: unknown) => typeof value === "string" ? value : value && typeof value === "object" && typeof (value as RecordValue).userId === "string" ? (value as RecordValue).userId : undefined;
const allowedAction = (action: string, item: RecordValue, userId: string) => {
	const presenter = userIdOf(item.presenter);
	const owner = typeof item.createdBy === "string" ? item.createdBy : presenter;
	if (["offer", "cancelOffer", "acceptTake", "rejectTake", "event"].includes(action)) return userId === presenter;
	if (action === "acceptOffer" || action === "rejectOffer") return userId === userIdOf(item.offeredUser);
	if (action === "cancelTake") return userId === userIdOf(item.requestedBy);
	if (action === "forceTake") return userId === owner;
	return true;
};
const metadata = (item: RecordValue) => ({ presentationId: item.presentationId, artifactId: item.artifactId, presenter: item.presenter, leader: item.presenter, createdAt: item.createdAt, status: item.status });

export default {
	name: "shared-state-streaming",
	prefix,
	handle: async ({ path, method, body, url }) => {
		const route = path.slice(prefix.length);
		if (method === "GET") {
			if (route === "/active-artifacts") {
				const items = (await entries("artifact")).filter((item) => item.latestEvents?.length || item.presentations?.length);
				return json({ artifacts: items.slice(0, Math.max(0, Number(url.searchParams.get("size")) || 100)).map((item) => ({ artifactId: item.artifactId, lastUpdated: item.updatedAt })) });
			}
			if (route === "/feature-flags") {
				const items = await entries("presentation");
				return json({ presentationEnabled: true, activePresentationCount: items.filter((item) => item.status === "ACTIVE").length });
			}
			if (route === "/migration-status") {
				return json({ migratedArtifactCount: (await entries("artifact")).length, migrationComplete: true });
			}
			const match = route.match(/^\/(artifact-state|list-presentations|list-presentations-with-followers|presentation|user-state)\/([^/]+)$/);
			if (!match) return undefined;
			const id = decodeURIComponent(match[2]);
			if (match[1] === "user-state") return json((await load(user(id))) ?? { userId: id, state: {} });
			if (match[1] === "presentation") {
				const item = await load(presentation(id));
				return item ? json({ ...item, metadata: metadata(item), latestEvents: item.events.filter((event: RecordValue) => event.type === "event"), offeredControl: item.offeredUser ? [item.offeredUser] : [], requestingControl: item.requestedBy ? [item.requestedBy] : [] }) : resourceNotFound("presentation", id);
			}
			if (match[1] === "artifact-state") return json((await load(artifact(id))) ?? { artifactId: id, latestEvents: [], presentations: [], openBy: {}, openByPeered: {} });
			const items = (await entries("presentation")).filter((item) => item.artifactId === id && item.status === "ACTIVE");
			if (match[1] === "list-presentations-with-followers") return json({ presentations: items.map(metadata), followers: Object.fromEntries(items.map((item) => [item.presentationId, item.followers ?? {}])) });
			return json({ presentations: items.map(metadata) });
		}
		if (method !== "PUT") return undefined;
		const input = await body();
		if (!input || typeof input !== "object" || Array.isArray(input)) return invalidArgument("expected an object");
		if (route === "/user-state") {
			const id = idOf(input, "userId") || currentUser().id;
			if (id !== currentUser().id && !currentUser().isAdmin) return permissionDenied();
			const value = { ...(await load(user(id))), ...input, userId: id };
			await save(user(id), value);
			return json(value);
		}
		if (route === "/bulk-user-status" || route === "/bulk-user-status-v2") {
			const requests = Array.isArray(input.requests) ? input.requests : Array.isArray(input.userIds) ? input.userIds.map((userId: string) => ({ userId })) : [];
			const responses = await Promise.all(requests.map(async (request: RecordValue) => {
				const id = idOf(request, "userId");
				return { ...request, ...(await load(user(id)) ?? { userId: id, lastOffline: null, lastOnline: null }) };
			}));
			return json({ responses });
		}
		if (route === "/trending-artifacts") {
			const items = await entries("artifact");
			const size = Number(input.size) || 20;
			return json({ artifacts: items.sort((a, b) => (b.latestEvents?.length ?? 0) - (a.latestEvents?.length ?? 0)).slice(0, size).map((item) => ({ artifactId: item.artifactId, eventCount: item.latestEvents?.length ?? 0 })) });
		}
		if (route === "/artifact-event") {
			const id = idOf(input, "artifactId");
			if (!id) return invalidArgument("artifactId is required");
			const previous = (await load(artifact(id))) ?? { artifactId: id, latestEvents: [], openBy: {}, openByPeered: {} };
			const value = { ...previous, latestEvents: [...previous.latestEvents, input], updatedAt: new Date().toISOString() };
			await save(artifact(id), value);
			return json({ artifactId: id, eventCount: value.latestEvents.length });
		}
		if (route === "/start-presentation") {
			const artifactId = idOf(input, "artifactId");
			const presentationId = idOf(input, "presentationId") || crypto.randomUUID();
			if (!artifactId) return invalidArgument("artifactId is required");
			const existing = await load(presentation(presentationId));
			if (existing && !currentUser().isAdmin && userIdOf(existing.presenter) !== currentUser().id) return permissionDenied();
			const value = { presentationId, artifactId, presenter: { userId: currentUser().id, clientId: input.clientId }, createdBy: currentUser().id, events: [], followers: {}, status: "ACTIVE", createdAt: new Date().toISOString() };
			await save(presentation(presentationId), value);
			const previous = (await load(artifact(artifactId))) ?? { artifactId, latestEvents: [], presentations: [] };
			await save(artifact(artifactId), { ...previous, presentations: [...(previous.presentations ?? []), presentationId] });
			return json({ metadata: metadata(value) });
		}
		const actions: Record<string, string> = {
			"offer-control-presentation": "offer", "accept-offer-control-presentation": "acceptOffer", "reject-offer-control-presentation": "rejectOffer", "cancel-offer-control-presentation": "cancelOffer",
			"take-control-presentation": "take", "accept-take-control-presentation": "acceptTake", "reject-take-control-presentation": "rejectTake", "cancel-take-control-presentation": "cancelTake", "force-take-control-presentation": "forceTake",
			"apply-presentation-event": "event",
		};
		const action = actions[route.slice(1)];
		if (!action) return undefined;
		const id = idOf(input, "presentationId");
		if (!id) return invalidArgument("presentationId is required");
		const previous = await load(presentation(id));
		if (!previous) return resourceNotFound("presentation", id);
		if (!currentUser().isAdmin && !allowedAction(action, previous, currentUser().id)) return permissionDenied();
		const event = { type: action, ...input, at: new Date().toISOString(), actor: currentUser().id };
		const next = { ...previous, events: [...previous.events, event] };
		if (action === "offer") next.offeredUser = input.offeredUser;
		if (action === "cancelOffer" || action === "rejectOffer") next.offeredUser = null;
		if (action === "take") next.requestedBy = { userId: currentUser().id, clientId: input.clientId };
		if (action === "cancelTake" || action === "rejectTake") next.requestedBy = null;
		if (action === "acceptOffer" || action === "forceTake") { next.presenter = { userId: currentUser().id, clientId: input.clientId }; next.offeredUser = null; }
		if (action === "acceptTake") { next.presenter = input.acceptedPresenter ?? next.requestedBy; next.requestedBy = null; }
		await save(presentation(id), next);
		return json({ metadata: metadata(next), event });
	},
} satisfies Service;
