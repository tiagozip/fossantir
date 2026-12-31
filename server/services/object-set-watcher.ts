import type { ServerWebSocket } from "bun";
import { authorize, READ } from "../lib/access";
import { type CurrentUser, currentUser, userContext } from "../lib/current-user";
import { definitionOfSet } from "../lib/monitor-runtime";
import { type ObjectEdit, onObjectEdit } from "../lib/object-changes";
import { persistentMap } from "../lib/persistent-state";
import { me } from "../lib/store";
import { type Ctx, json, type Service } from "../router";
import { objectRidsOfDefinition } from "./object-set-service";

const prefix = "/object-set-watcher/api";
type StoredWatcher = Array<[string, unknown]>;
const persistedWatchers = await persistentMap<string, StoredWatcher>(
	"object-set-watcher",
	"watchers",
);
const watchers = new Map<string, Map<string, unknown>>(
	[...persistedWatchers.map].map(([scope, entries]) => [
		scope,
		new Map(entries),
	]),
);
const persistedCounters = await persistentMap<string, number>(
	"object-set-watcher",
	"counters",
);
let nextSubscriptionId = persistedCounters.map.get("nextSubscriptionId") ?? 1;
const saveWatchers = () => {
	persistedWatchers.map.clear();
	for (const [scope, entries] of watchers) {
		persistedWatchers.map.set(scope, [...entries.entries()]);
	}
	persistedWatchers.save();
};
const saveNextSubscriptionId = () => {
	persistedCounters.map.set("nextSubscriptionId", nextSubscriptionId);
	persistedCounters.save();
};

type SocketData = {
	message: (ws: ServerWebSocket<unknown>, message: string | Buffer) => void;
	close: (ws: ServerWebSocket<unknown>) => void;
};

type Sender = Pick<ServerWebSocket<unknown>, "send">;
type Subscription = {
	id: string;
	socket: Sender;
	objectSet: unknown;
	user: CurrentUser;
	members: Promise<Set<string>>;
};

const subscriptions = new Map<string, Subscription>();

const membersOf = (user: CurrentUser, objectSet: unknown) =>
	userContext.run(user, () => resolveMembers(objectSet));

const resolveMembers = async (objectSet: unknown) => {
	try {
		const definition =
			typeof objectSet === "string"
				? await definitionOfSet(objectSet)
				: objectSet;
		if (!definition) return new Set<string>();
		return new Set(await objectRidsOfDefinition(definition));
	} catch {
		return new Set<string>();
	}
};

const objectOf = (edit: ObjectEdit, removed: boolean) => {
	const row = (removed ? (edit.before ?? edit.after) : edit.after) ?? {};
	return {
		...row,
		__apiName: edit.typeId,
		__primaryKey: edit.primaryKey,
		[edit.primaryKeyField]: edit.primaryKey,
	};
};

const notify = async (edit: ObjectEdit) => {
	await Promise.all(
		[...subscriptions.values()].map(async (subscription) => {
			const readable = await authorize(
				edit.typeRid,
				READ,
				subscription.user,
			).catch(() => undefined);
			if (!readable?.allowed) return;
			const previous = await subscription.members;
			const current = await membersOf(
				subscription.user,
				subscription.objectSet,
			);
			subscription.members = Promise.resolve(current);
			const was = previous.has(edit.objectRid);
			const is = current.has(edit.objectRid);
			const priorRid =
				edit.before && edit.before[edit.primaryKeyField] !== edit.primaryKey;
			if (!was && !is && !priorRid) return;
			const removed = !is;
			try {
				subscription.socket.send(
					JSON.stringify({
						type: "objectSetChanged",
						objectSetChanged: {
							id: subscription.id,
							confidenceValue: 100,
							updates: [
								{
									type: "object",
									state: removed ? "REMOVED" : "ADDED_OR_UPDATED",
									object: objectOf(edit, removed),
								},
							],
						},
					}),
				);
			} catch {
				subscriptions.delete(subscription.id);
			}
		}),
	);
};

onObjectEdit(notify);

const routes = new Set([
	"/batchEnableWatcher",
	"/batchEnableWatcherV2",
	"/object-set-watcher/batchEnableWatcher",
	"/object-set-watcher/batchEnableWatcherV2",
]);

const invalidRequest = () =>
	json(
		{
			errorCode: "INVALID_ARGUMENT",
			errorName: "ObjectSetWatchService:InvalidRequest",
		},
		{ status: 400 },
	);

const subscriptionRid = () => {
	const rid = `ri.object-set-watcher.main.subscription.${nextSubscriptionId++}`;
	saveNextSubscriptionId();
	return rid;
};

const readSocketRequest = (message: string | Buffer) => {
	if (message === "ping") return undefined;
	try {
		const request = JSON.parse(String(message));
		return Array.isArray(request?.requests) && typeof request.id === "string"
			? request
			: undefined;
	} catch {
		return undefined;
	}
};

export const objectSetWatcherSocketData = (): SocketData => {
	const user = currentUser();
	const owned = new Set<string>();
	return {
		message(ws, message) {
			const request = readSocketRequest(message);
			if (!request) return;
			const responses = request.requests.map((entry: any) => {
				const id = subscriptionRid();
				const objectSet = entry?.objectSet;
				owned.add(id);
				subscriptions.set(id, {
					id,
					socket: ws,
					objectSet,
					user,
					members: membersOf(user, objectSet),
				});
				return { type: "success", success: { id } };
			});
			ws.send(
				JSON.stringify({
					type: "subscribeResponses",
					subscribeResponses: { id: request.id, responses },
				}),
			);
		},
		close() {
			for (const id of owned) subscriptions.delete(id);
			owned.clear();
		},
	};
};

export default {
	name: "object-set-watcher",
	prefix,
	async handle(ctx: Ctx) {
		const path = ctx.path.slice(prefix.length);
		if (ctx.method !== "POST" || !routes.has(path)) return undefined;

		const request = await ctx.body();
		if (
			!Array.isArray(request?.requests) ||
			(request.ontologyBranchRid != null &&
				typeof request.ontologyBranchRid !== "string")
		)
			return invalidRequest();

		const scope = JSON.stringify([
			me.id,
			request.ontologyBranchRid ?? null,
			path.endsWith("V2") ? "v2" : "v1",
		]);
		const enabled = watchers.get(scope) ?? new Map<string, unknown>();
		for (const entry of request.requests) {
			enabled.set(JSON.stringify(entry), entry);
		}
		watchers.set(scope, enabled);
		saveWatchers();
		return new Response(null, { status: 204 });
	},
} satisfies Service;
