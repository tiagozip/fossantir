import { kvGet, kvSet, migrate, pg } from "../db";
import { listGroups } from "../lib/accounts";
import { currentUser } from "../lib/current-user";
import { type Ctx, json, type Service } from "../router";

type Subscription = {
	channel: string;
	memberId: string;
	memberType: "USER" | "GROUP";
	reason?: string;
	createdAt: string;
};

const namespace = "notification-subscriptions";
const keyOf = (channel: string, type: string, id: string) => JSON.stringify([channel, type, id]);
const strings = (value: unknown): string[] => Array.isArray(value) ? [...new Set(value.filter((item): item is string => typeof item === "string" && item.length > 0))] : [];
const read = async () => {
	await migrate();
	const rows = await pg`select value from kv where namespace = ${namespace} order by key`;
	return rows.map((row) => row.value as Subscription);
};

export default {
	name: "subscriptions",
	prefix: "/notifications/api",
	async handle(ctx: Ctx) {
		const path = ctx.path.slice(this.prefix.length);
		const channelRoute = /^\/subscribed\/channel\/([^/]+)(\/details)?$/.exec(path);
		if (channelRoute && ctx.method === "GET") {
			const channel = decodeURIComponent(channelRoute[1]);
			const subscription = await kvGet<Subscription>(namespace, keyOf(channel, "USER", currentUser().id));
			return json(channelRoute[2] ? subscription ?? null : Boolean(subscription));
		}
		if (ctx.method !== "POST" || !["/subscribed", "/unsubscribed", "/subscribed/list", "/subscribed/map", "/subscribed/members", "/subscriptions/list", "/subscriptions/list/all"].includes(path)) return undefined;
		const request = await ctx.body();
		const channels = strings(Array.isArray(request) ? request : request?.channels);
		if (path === "/subscribed" || path === "/unsubscribed") {
			if (!channels.length && request?.all !== true) return json({ errorName: "Default:InvalidArgument" }, 400);
			const self = currentUser();
			const users = strings(request?.users);
			const groups = strings(request?.groups);
			const members = [...users.map((memberId) => ({ memberId, memberType: "USER" as const })), ...groups.map((memberId) => ({ memberId, memberType: "GROUP" as const }))];
			if (!members.length) members.push({ memberId: self.id, memberType: "USER" });
			if (!self.isAdmin) {
				const ownGroups = new Set((await listGroups()).filter((group) => group.members.includes(self.id)).flatMap((group) => [group.id, group.name]));
				const forbidden = members.some((member) => member.memberType === "USER" ? member.memberId !== self.id : !ownGroups.has(member.memberId));
				if (forbidden) return json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, 403);
			}
			await migrate();
			if (path === "/unsubscribed") {
				const records = await read();
				for (const record of records) {
					if ((!channels.length || channels.includes(record.channel)) && members.some((member) => member.memberId === record.memberId && member.memberType === record.memberType))
						await pg`delete from kv where namespace = ${namespace} and key = ${keyOf(record.channel, record.memberType, record.memberId)}`;
				}
			} else {
				for (const channel of channels) for (const member of members) {
					const key = keyOf(channel, member.memberType, member.memberId);
					const existing = await kvGet<Subscription>(namespace, key);
					await kvSet(namespace, key, { channel, ...member, ...(typeof request.reason === "string" ? { reason: request.reason } : {}), createdAt: existing?.createdAt ?? new Date().toISOString() });
				}
			}
			return new Response(null, { status: 204 });
		}
		const records = await read();
		if (path.startsWith("/subscriptions/")) {
			const self = currentUser();
			const requested = strings(Array.isArray(request) ? request : request?.users);
			if (!self.isAdmin && requested.some((id) => id !== self.id)) return json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, 403);
			if (!self.isAdmin && path.endsWith("/all")) return json([...new Set(records.filter((record) => record.memberType === "USER" && record.memberId === self.id).map((record) => record.channel))]);
			const users = requested;
			const memberIds = users.length ? users : [self.id];
			const values = records.filter((record) => record.memberType === "USER" && (path.endsWith("/all") && !users.length || memberIds.includes(record.memberId)));
			return json([...new Set(values.map((record) => record.channel))]);
		}
		const selected = records.filter((record) => channels.includes(record.channel));
		if (path === "/subscribed/list") return json([...new Set(selected.filter((record) => record.memberType === "USER").map((record) => record.memberId))]);
		return json(Object.fromEntries(channels.map((channel) => [channel, selected.filter((record) => record.channel === channel && (path === "/subscribed/members" || record.memberType === "USER")).map((record) => path === "/subscribed/members" ? { id: record.memberId, type: record.memberType } : record.memberId)])));
	},
} satisfies Service;
