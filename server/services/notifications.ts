import { me } from "../lib/store";
import { json, type Service } from "../router";
import { kvGet, kvSet, kvWriter } from "../db/index";
import { invalidArgument, permissionDenied } from "../lib/conjure";
import { currentUser, LEGACY_USER_ID } from "../lib/current-user";
import type { ServerWebSocket } from "bun";

type Socket = Pick<ServerWebSocket<unknown>, "send" | "close">;

export type Notification = {
	id: string;
	_id: string;
	__typename: string;
	acknowledged: boolean;
	prerenderedHtml: null;
	notification: {
		id: string;
		_id: string;
		__typename: string;
		type: string;
		created: {
			time: string;
			user: { id: string; _id: string; __typename: string };
		};
		arguments: Record<string, unknown>;
		safeArguments: Record<string, unknown>;
		isPinned: boolean;
		isRevoked: boolean;
		resource: unknown;
		sharer: unknown;
	};
};

const notificationsByUser = (await kvGet<Record<string, Notification[]>>("notifications", "items").catch(() => undefined)) ?? {};
const saveNotifications = kvWriter("notifications", "items", () => notificationsByUser);

const gqlTypeByApiType: Record<string, string> = {
	"compass:share": "RESOURCE_SHARED",
	"data-health:check-failed": "HEALTH_CHECK_FAILED",
	"data-health:check-warning": "HEALTH_CHECK_WARNING",
	"data-health:check-error": "HEALTH_CHECK_ERROR",
	"data-health:check-passed": "HEALTH_CHECK_PASSED",
	"data-health:check-status-changed": "HEALTH_CHECK_STATUS_CHANGED",
	"data-health:check-group-failed": "HEALTH_CHECK_GROUP_FAILED",
	"data-health:check-group-warning": "HEALTH_CHECK_GROUP_WARNING",
	"data-health:check-group-error": "HEALTH_CHECK_GROUP_ERROR",
	"data-health:check-group-passed": "HEALTH_CHECK_GROUP_PASSED",
	"data-health:check-group-digest": "HEALTH_CHECK_GROUP_DIGEST",
	"data-health:monitor-status-changed": "HEALTH_CHECK_MONITOR_STATUS_CHANGED",
	"object-sentinel:monitor-triggered-v3": "AUTOMATE_MONITOR_TRIGGERED",
	"object-sentinel:monitor-error-v1": "AUTOMATE_MONITOR_ERROR",
	"object-sentinel:monitor-recovered-v1": "AUTOMATE_MONITOR_RECOVERED",
	"object-sentinel:monitor-other-event-v1": "AUTOMATE_MONITOR_OTHER_EVENT",
	"recipes:notification:v1": "RECIPES_WORKFLOW_NOTIFICATION",
	"recipes:success:notification:v1": "RECIPES_WORKFLOW_SUCCESS",
	"recipes:failure:notification:v1": "RECIPES_WORKFLOW_FAILED",
	"recipes:recipients-with-access-info:notification:v1":
		"RECIPES_WORKFLOW_FAILED_TO_NOTIFY_USERS",
	"recipes:expiration:notification:v0": "RECIPES_WORKFLOW_EXPIRATION_V0",
	"recipes:expiration-warning:notification:v0":
		"RECIPES_WORKFLOW_EXPIRATION_WARNING_V0",
};

export const pushNotification = (input: {
	id?: string;
	type: string;
	typename?: string;
	time?: string;
	isPinned?: boolean;
	arguments?: Record<string, unknown>;
	safeArguments?: Record<string, unknown>;
	resource?: unknown;
	sharer?: unknown;
}, userId = currentUser().id): Notification => {
	const id = input.id ?? `notif-${crypto.randomUUID()}`;
	const entry: Notification = {
		__typename: "UserNotification",
		id,
		_id: `UserNotification:${id}`,
		acknowledged: false,
		prerenderedHtml: null,
		notification: {
			__typename: input.typename ?? "GenericNotification",
			id,
			_id: `Notification:${id}`,
			type: input.type,
			created: {
				time: input.time ?? new Date().toISOString(),
				user: { __typename: "User", id: me.id, _id: `User:${me.id}` },
			},
			arguments: input.arguments ?? {},
			safeArguments: input.safeArguments ?? {},
			isPinned: input.isPinned === true,
			isRevoked: false,
			resource: input.resource ?? null,
			sharer: input.sharer ?? null,
		},
	};
	notificationsByUser[userId] ??= [];
	notificationsByUser[userId].push(entry);
	saveNotifications();
	deliver(userId, entry);
	return entry;
};

export const listNotifications = (): Notification[] =>
	[...(notificationsByUser[currentUser().id] ?? [])].reverse();
type NotificationSubscriber = (notification: Notification) => void;
const subscribers = new Map<NotificationSubscriber, string>();

export const subscribeNotifications = (
	cb: NotificationSubscriber,
	userId = currentUser().id,
) => {
	subscribers.set(cb, userId);
	return () => subscribers.delete(cb);
};

const deliver = (userId: string, item: Notification) => {
	for (const [cb, subscriber] of subscribers) if (subscriber === userId) cb(item);
};

export const notificationResolvers = (
	resource: (args: { rid: string }) => unknown,
	user: () => unknown,
) => ({
	notifications: (args: {
		pageSize?: number;
		pageToken?: string;
		filter?: { types?: string[] };
	}) => {
		const userNotifications = notificationsByUser[currentUser().id] ?? [];
		const values = userNotifications.filter(
			(n) =>
				!args.filter?.types?.length ||
				args.filter.types.includes(n.notification.type) ||
				args.filter.types.includes(
					gqlTypeByApiType[n.notification.type] ?? n.notification.type,
				) ||
				args.filter.types.includes(
					n.notification.__typename.toUpperCase().replace(/NOTIFICATION$/, ""),
				),
		);
		values.reverse();
		const offset = Math.max(0, Number(args.pageToken) || 0);
		const size = Math.min(100, Math.max(1, Number(args.pageSize) || 20));
		return {
			__typename: "UserNotificationPage",
			values: values.slice(offset, offset + size),
			nextPageToken:
				offset + size < values.length ? String(offset + size) : null,
		};
	},
	acknowledgeNotificationsV2: (args: { ids?: string[] }) => {
		const userNotifications = notificationsByUser[currentUser().id] ?? [];
		const values = userNotifications.filter((item) => args.ids?.includes(item.id));
		for (const item of values) item.acknowledged = true;
		if (values.length > 0) saveNotifications();
		return values;
	},
});

const prefix = "/notifications/api";
const inboxView = (item: Notification) => ({
	...item,
	notification: {
		...item.notification,
		notificationType: item.notification.type,
		author: item.notification.created.user.id,
		timestamp: item.notification.created.time,
		state: { pinned: item.notification.isPinned, revoked: item.notification.isRevoked },
		safeEmailXmlMetadataArguments: item.notification.safeArguments,
		channels: [],
		attachments: [],
	},
});
type Settings = {
	customSettings: Record<string, unknown>;
	ignorePushTypes: string[];
	ignorePushTypesByDeliveryMechanism: Record<string, string[]>;
	emailOff: boolean;
};

const settingsKey = (id: string) =>
	id === LEGACY_USER_ID ? "settings" : `settings:${id}`;
const readSettings = async (id: string): Promise<Settings> =>
	(await kvGet<Settings>("notifications", settingsKey(id))) ?? {
		customSettings: {},
		ignorePushTypes: [],
		ignorePushTypesByDeliveryMechanism: { DESKTOP: ["*"] },
		emailOff: false,
	};

const svc: Service = {
	name: "notifications",
	prefix,
	handle: async ({ path, method, body, url }) => {
		const rest = path.slice(prefix.length);
		if (rest === "/notifications" && method === "POST") {
			const input = await body();
			if (typeof input.type !== "string" || !input.type)
				return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
			const item = pushNotification(input);
			await saveNotifications();
			return json(item);
		}
		if (rest === "/acknowledged") {
			const items = notificationsByUser[currentUser().id] ?? [];
			if (method === "GET")
				return json({ additions: items.filter((item) => item.acknowledged).map((item) => item.id) });
			if (method === "PUT") {
				const input = await body();
				const additions = new Set(input.additions ?? []);
				const removals = new Set(input.removals ?? []);
				for (const item of items) {
					if (additions.has(item.id)) item.acknowledged = true;
					if (removals.has(item.id)) item.acknowledged = false;
				}
				await kvSet("notifications", "items", notificationsByUser);
				return json({ additions: items.filter((item) => additions.has(item.id) && item.acknowledged).map((item) => item.id) });
			}
		}
		const stateMatch = rest.match(/^\/notifications\/([^/]+)\/state$/);
		if (stateMatch && method === "PUT") {
			const item = (notificationsByUser[currentUser().id] ?? []).find((item) => item.id === decodeURIComponent(stateMatch[1]));
			if (!item) return json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound" }, 404);
			const input = await body();
			for (const [key, value] of [["isPinned", input.pinned ?? input.isPinned], ["isRevoked", input.revoked ?? input.isRevoked]] as const)
				if (typeof value === "boolean") item.notification[key] = value;
			if (typeof input.acknowledged === "boolean") item.acknowledged = input.acknowledged;
			await kvSet("notifications", "items", notificationsByUser);
			return json(item);
		}
		if ((rest === "/notifications/pinned/latest" && method === "GET") || (rest === "/notifications/acknowledge" && method === "POST")) {
			const types = url.searchParams.getAll("notificationTypes").flatMap((value) => value.split(","));
			const limit = Math.min(100, Math.max(0, Number(url.searchParams.get("limit") ?? 20) || 0));
			const values = listNotifications().filter((item) =>
				(rest !== "/notifications/pinned/latest" || item.notification.isPinned) &&
				(url.searchParams.get("includeRevoked") === "true" || !item.notification.isRevoked) &&
				(!types.length || types.includes(item.notification.type))
			).slice(0, limit);
			if (method === "POST") {
				for (const item of values) item.acknowledged = true;
				await kvSet("notifications", "items", notificationsByUser);
			}
			return json({ values: values.map(inboxView), nextPageToken: null });
		}
		if (rest === "/settings" && method === "GET")
			return json(await readSettings(currentUser().id));
		if (rest === "/batch/settings" && method === "POST") {
			const requested = await body();
			const userIds = Array.isArray(requested)
				? requested
				: requested?.userIds ?? requested?.users ?? [];
			if (!Array.isArray(userIds) || userIds.some((id) => typeof id !== "string"))
				return invalidArgument();
			const caller = currentUser();
			const entries = await Promise.all(
				userIds.map(async (id) => {
					if (id === caller.id) return [id, await readSettings(id)] as const;
					if (!caller.isAdmin) return [id, null] as const;
					return [
						id,
						(await kvGet<Settings>("notifications", settingsKey(id))) ?? null,
					] as const;
				}),
			);
			return json(Object.fromEntries(entries));
		}
		if (rest === "/settings" && method === "POST") {
			const caller = currentUser();
			const target = url.searchParams.get("onBehalfOf")?.trim() || caller.id;
			if (target !== caller.id && !caller.isAdmin) return permissionDenied();
			const settings = await readSettings(target);
			const patch = await body();
			for (const [mechanism, changes] of Object.entries(
				patch.ignorePushTypesByDeliveryMechanism ?? {},
			)) {
				const ignored = new Set(
					settings.ignorePushTypesByDeliveryMechanism[mechanism] ?? [],
				);
				for (const [type, disabled] of Object.entries(
					changes as Record<string, boolean>,
				)) {
					if (disabled) ignored.add(type);
					else ignored.delete(type);
				}
				settings.ignorePushTypesByDeliveryMechanism[mechanism] = [...ignored];
			}
			const ignored = new Set(settings.ignorePushTypes);
			for (const [type, disabled] of Object.entries(
				patch.ignorePushTypes ?? {},
			)) {
				if (disabled) ignored.add(type);
				else ignored.delete(type);
			}
			settings.ignorePushTypes = [...ignored];
			Object.assign(settings.customSettings, patch.customSettings ?? {});
			if (typeof patch.emailOff === "boolean")
				settings.emailOff = patch.emailOff;
			await kvSet("notifications", settingsKey(target), settings);
			return json(settings);
		}

		if (method === "GET" && (rest === "/notifications" || rest === "/notifications/latest")) {
			const userNotifications = notificationsByUser[currentUser().id] ?? [];
			const types = url.searchParams.getAll("notificationTypes").flatMap((value) => value.split(","));
			const offset = Math.max(0, Number(url.searchParams.get("pageStart")) || 0);
			const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("pageLimit")) || 20));
			const matched = [...userNotifications].reverse().filter((item) =>
				(url.searchParams.get("includeRevoked") === "true" || !item.notification.isRevoked) &&
				(!types.length || types.includes(item.notification.type)),
			);
			return json({ values: matched.slice(offset, offset + limit).map(inboxView), nextPageToken: offset + limit < matched.length ? String(offset + limit) : null });
		}
		if (method === "GET" && rest === "/notifications/unread-count") {
			const userNotifications = notificationsByUser[currentUser().id] ?? [];
			return json({
				count: userNotifications.filter((item) => !item.acknowledged).length,
			});
		}
		if (method === "POST" && rest === "/notifications/mark-read") {
			const request = await body();
			const userNotifications = notificationsByUser[currentUser().id] ?? [];
			let changed = false;
			for (const item of userNotifications) {
				if (!request.ids || request.ids.includes(item.id)) {
					if (!item.acknowledged) changed = true;
					item.acknowledged = true;
				}
			}
			if (changed) saveNotifications();
			return json({ ok: true });
		}
		if (method === "POST" && rest === "/trigger-live") {
			const request = await body();
			const id = `live-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
			const item: Notification = {
				__typename: "UserNotification",
				id,
				_id: `UserNotification:${id}`,
				acknowledged: false,
				prerenderedHtml: null,
				notification: {
					__typename: "ResourceSharedNotification",
					id,
					_id: `Notification:${id}`,
					type: "compass:share",
					created: {
						time: new Date().toISOString(),
						user: { __typename: "User", id: me.id, _id: `User:${me.id}` },
					},
					arguments: {},
					safeArguments: {},
					isPinned: false,
					isRevoked: false,
					resource: { rid: request.rid ?? "ri.foundry.main.dataset.live" },
					sharer: { __typename: "User", id: me.id, _id: `User:${me.id}` },
				},
			};
			const userId = currentUser().id;
			notificationsByUser[userId] ??= [];
			notificationsByUser[userId].push(item);
			saveNotifications();
			deliver(userId, item);
			return json(item);
		}
		return undefined;
	},
};
export default svc;

const mapType = (type: string) => {
	switch (type) {
		case "compass:share": return "ResourceSharedNotification";
		case "build2:build-succeeded": return "BuildSucceededNotification";
		case "build2:build-failed": return "BuildFailedNotification";
		case "build2:build-canceled": return "BuildCanceledNotification";
		case "build2:job-succeeded": return "BuildJobSucceededNotification";
		case "build2:job-failed": return "BuildJobFailedNotification";
		case "approvals:added-as-reviewer": return "AddedAsApprovalRequestReviewerNotification";
		case "approvals:request-closed": return "ApprovalRequestClosedNotification";
		case "approvals:reviewer-nudge": return "ApprovalRequestReviewNudgeNotification";
		case "approvals:request-created": return "ApprovalRequestCreatedNotification";
		case "approvals:invocation-succeeded": return "ApprovalRequestInvocationSucceededNotification";
		case "compass:request-access-to-resource": return "LegacyResourceAccessRequestedNotification";
		case "schedule:paused": return "SchedulePausedNotification";
		default: return "UserNotification";
	}
};

export const addNotification = async (
	targetUserId: string,
	type: string,
	args: Record<string, unknown> = {},
	resource: unknown = null,
	sharer: unknown = null,
	authorId = currentUser().id,
) => {
	const id = crypto.randomUUID();
	const item: Notification = {
		__typename: "UserNotification",
		id,
		_id: `UserNotification:${id}`,
		acknowledged: false,
		prerenderedHtml: null,
		notification: {
			__typename: mapType(type),
			id,
			_id: `Notification:${id}`,
			type,
			created: {
				time: new Date().toISOString(),
				user: { __typename: "User", id: authorId, _id: `User:${authorId}` },
			},
			arguments: args,
			safeArguments: {},
			isPinned: false,
			isRevoked: false,
			resource,
			sharer,
		},
	};
	if (!notificationsByUser[targetUserId]) notificationsByUser[targetUserId] = [];
	notificationsByUser[targetUserId].push(item);
	saveNotifications();
	deliver(targetUserId, item);

	const payload = JSON.stringify({
		data: {
			__typename: "Query",
			userNotifications: item,
		},
	});
	const { activeNotificationSockets, notificationSocketUsers } = await import("./graphql-subscriptions");
	for (const socket of activeNotificationSockets) {
		const owner = notificationSocketUsers.get(socket);
		if (owner === undefined || owner === targetUserId) socket.send(payload);
	}
};
