import { kvGet, migrate, pg, transaction } from "../db";
import { listUsers } from "../lib/accounts";
import { conflict, invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { isDataset } from "../lib/store";
import { type Service, json } from "../router";

const prefix = "/gotham-matrix-service";
type Data = Record<string, unknown>;
type Channel = Data & {
	channelGid: string;
	roomId: string;
	members: string[];
	botEnabled: boolean;
	archived: boolean;
	integrations: string[];
	syncs: Data[];
	aipEnabled: boolean;
	audioThreadActive: boolean;
};
const record = (value: unknown): Data =>
	value && typeof value === "object" && !Array.isArray(value)
		? (value as Data)
		: {};
const text = (value: unknown) => (typeof value === "string" ? value : "");
const strings = (value: unknown): string[] =>
	Array.isArray(value)
		? value.filter((v): v is string => typeof v === "string")
		: [];
const gid = (b: Data) => text(b.channelGid ?? b.gid ?? b.channelRid);
const room = (b: Data) => text(b.roomId ?? b.matrixRoomId);
const ids = (b: Data, ...keys: string[]) =>
	keys.flatMap((key) => strings(b[key]));
const channel = async (
	id: string,
	key: "channel_gid" | "room_id" = "channel_gid",
	lock = false,
) => {
	if (!id) return undefined;
	const suffix = lock ? pg`for update` : pg``;
	const rows =
		key === "room_id"
			? await pg`select data from matrix_channels where room_id = ${id} ${suffix}`
			: await pg`select data from matrix_channels where channel_gid = ${id} ${suffix}`;
	return rows[0]?.data as Channel | undefined;
};
const save = async (c: Channel) => {
	await pg`insert into matrix_channels (channel_gid, room_id, data) values (${c.channelGid}, ${c.roomId}, ${c as object}) on conflict (channel_gid) do update set room_id = excluded.room_id, data = excluded.data`;
	return c;
};
const missing = () => resourceNotFound();
const member = (c: Channel | undefined) =>
	Boolean(c && (currentUser().isAdmin || c.members.includes(currentUser().id)));
const accessible = (c: Channel | undefined) => (member(c) ? c : undefined);
const integration = async (namespace: string, name: string) =>
	(
		await pg`select data from matrix_chat_integrations where namespace_rid = ${namespace} and integration_name = ${name}`
	)[0]?.data as Data | undefined;
const setIntegration = async (namespace: string, name: string, data: Data) =>
	pg`insert into matrix_chat_integrations (namespace_rid, integration_name, data) values (${namespace}, ${name}, ${data as object}) on conflict (namespace_rid, integration_name) do update set data = excluded.data`;
const allChannels = async () =>
	(await pg`select data from matrix_channels order by channel_gid`).map(
		(r) => r.data as Channel,
	);
const configured = async (key: string, fallback: unknown) =>
	(await kvGet<unknown>("matrix-companion", key)) ?? fallback;

const matrixCompanion: Service = {
	name: "matrix-companion",
	prefix,
	async handle({ path, method, body, url }) {
		const rest = path.slice(
			path.startsWith("/ai-fde/api/")
				? "/ai-fde/api/gotham-matrix-service".length
				: prefix.length,
		);
		const b = method === "GET" ? {} : record(await body());
		await migrate();
		if (
			method === "POST" &&
			["/create-channel", "/create-discussion", "/create-dm"].includes(rest)
		) {
			const channelGid =
				gid(b) ||
				`ri.gotham-matrix-service.main.channel.${crypto.randomUUID()}`;
			if (await channel(channelGid)) return conflict();
			const roomId = room(b) || `!${crypto.randomUUID()}:local`;
			const members = [
				...new Set([
					currentUser().id,
					...ids(b, "members", "userIds", "multipassIds", "invitees"),
				]),
			];
			const created: Channel = {
				...b,
				channelGid,
				roomId,
				members,
				botEnabled: false,
				archived: false,
				integrations: [],
				syncs: [],
				aipEnabled: false,
				audioThreadActive: false,
				type: rest.slice(8).toUpperCase(),
			};
			const inserted =
				await pg`insert into matrix_channels (channel_gid, room_id, data) values (${channelGid}, ${roomId}, ${created as object}) on conflict do nothing returning channel_gid`;
			return inserted.length ? json(created) : conflict();
		}
		if (method === "GET" && rest === "/chat-integrations") {
			const namespace = url.searchParams.get("namespaceRid") ?? "";
			const rows =
				await pg`select data from matrix_chat_integrations where namespace_rid = ${namespace} order by integration_name`;
			return json({ integrations: rows.map((r) => r.data) });
		}
		if (
			(method === "POST" || method === "PUT") &&
			rest === "/chat-integration"
		) return transaction(async () => {
			const namespace = text(b.namespaceRid);
			const name = text(b.integrationName);
			if (!name) return invalidArgument();
			const previous =
				method === "PUT" ? await integration(namespace, name) : undefined;
			if (method === "PUT" && !previous) return missing();
			const nextName =
				method === "PUT" ? text(b.newIntegrationName) || name : name;
			const next = {
				...previous,
				...b,
				integrationName: nextName,
				namespaceRid: namespace,
				objectTypeRid:
					b.newObjectTypeRid ?? b.objectTypeRid ?? previous?.objectTypeRid,
				datasetRid: b.datasetRid ?? previous?.datasetRid,
			};
			if (method === "POST") {
				const inserted = await pg`insert into matrix_chat_integrations (namespace_rid, integration_name, data) values (${namespace}, ${name}, ${next as object}) on conflict do nothing returning integration_name`;
				return inserted.length ? json(next) : conflict();
			}
			if (nextName !== name) {
				if (await integration(namespace, nextName)) return conflict();
				await pg`delete from matrix_chat_integrations where namespace_rid = ${namespace} and integration_name = ${name}`;
			}
			await setIntegration(namespace, nextName, next);
			return json(next);
		});
		if (method === "DELETE" && rest.startsWith("/chat-integration/")) {
			const name = decodeURIComponent(rest.slice("/chat-integration/".length));
			const namespace = url.searchParams.get("namespaceRid") ?? "";
			const deleted =
				await pg`delete from matrix_chat_integrations where namespace_rid = ${namespace} and integration_name = ${name} returning data`;
			return deleted.length ? json({}) : missing();
		}
		if (method === "GET" && rest.startsWith("/aip-integration-status/")) {
			const c = accessible(
				await channel(
					decodeURIComponent(rest.slice("/aip-integration-status/".length)),
				),
			);
			return c
				? json({
						enabled: c.aipEnabled,
						channelGid: c.channelGid,
						datasetSyncs: c.syncs,
					})
				: missing();
		}
		if (
			(method === "GET" && rest === "/suggested-channels") ||
			(method === "PUT" && rest === "/suggested-channels-v2")
		) {
			const requested = text(b.userId);
			if (requested && requested !== currentUser().id && !currentUser().isAdmin)
				return permissionDenied();
			const viewer = requested || currentUser().id;
			const channels = (await allChannels()).filter(
				(c) =>
					!c.archived &&
					c.type === "CHANNEL" &&
					(!b.namespaceRid || c.namespaceRid === b.namespaceRid) &&
					(!b.excludeJoined || !c.members.includes(viewer)),
			);
			return json({ channels, suggestedChannels: channels });
		}
		if (method === "GET" && rest === "/bridge-status")
			return json({
				connected: false,
				channelCount: (await allChannels()).filter((c) => !c.archived).length,
				status: "LOCAL",
			});
		if (method === "GET" && rest === "/feature-flags")
			return json(
				await configured("feature-flags", {
					chatIntegrations: true,
					foundrySync: true,
				}),
			);
		if (method === "GET" && rest === "/realm-mapping")
			return json(await configured("realm-mapping", { realmMapping: {} }));
		if (method === "GET" && rest === "/server-configuration")
			return json(
				await configured("server-configuration", {
					homeserverUrl: "http://localhost",
					realm: "local",
				}),
			);
		if (method === "PUT" && rest === "/is-service-user") {
			const user = (await listUsers()).find(
				(u) => u.id === text(b.userId ?? b.multipassId),
			);
			return json({
				isServiceUser: Boolean(
					user &&
						(user.roles.includes("service-user") ||
							user.username.startsWith("service-")),
				),
			});
		}
		if (method === "PUT" && rest === "/lookup-multipass-ids") {
			const users = await listUsers();
			const matrixIds = ids(b, "matrixIds", "remoteIds", "userIds");
			return json({
				multipassIds: matrixIds.map(
					(id) =>
						users.find(
							(u) =>
								u.id === id ||
								u.username === id ||
								`@${u.username}:local` === id,
						)?.id ?? null,
				),
			});
		}
		if (method === "PUT" && rest === "/remote-ids") {
			const users = await listUsers();
			return json({
				remoteIds: ids(b, "userIds", "multipassIds").map((id) => {
					const u = users.find((entry) => entry.id === id);
					return u
						? { multipassId: id, remoteId: `@${u.username}:local` }
						: null;
				}),
			});
		}
		if (
			method === "PUT" &&
			["/lookup-channel-gid", "/lookup-room-id"].includes(rest)
		) {
			const c = accessible(
				rest === "/lookup-channel-gid"
					? await channel(room(b), "room_id")
					: await channel(gid(b)),
			);
			return c
				? json(
						rest === "/lookup-channel-gid"
							? { channelGid: c.channelGid }
							: { roomId: c.roomId },
					)
				: missing();
		}
		if (
			method === "PUT" &&
			[
				"/lookup-channel-gids",
				"/lookup-room-ids",
				"/lookup-channel-gids-and-access",
			].includes(rest)
		) {
			const byRooms = rest !== "/lookup-room-ids";
			const requested = byRooms
				? ids(b, "roomIds", "matrixRoomIds")
				: ids(b, "channelGids", "gids");
			const results = await Promise.all(
				requested.map(async (id) => {
					const c = accessible(
						await channel(id, byRooms ? "room_id" : "channel_gid"),
					);
					return c
						? {
								roomId: c.roomId,
								channelGid: c.channelGid,
								hasAccess: member(c) && !c.archived,
							}
						: null;
				}),
			);
			return json(
				byRooms
					? {
							channelGids: results.map((r) => r?.channelGid ?? null),
							channels: results,
						}
					: {
							roomIds: results.map((r) => r?.roomId ?? null),
							channels: results,
						},
			);
		}
		if (method === "PUT" && rest === "/bot-members") {
			const c = accessible(
				await channel(gid(b) || room(b), gid(b) ? "channel_gid" : "room_id"),
			);
			return c
				? json({
						members: c.botEnabled ? [text(c.botUserId) || "@bot:local"] : [],
						botEnabled: c.botEnabled,
					})
				: missing();
		}
		if (
			(method === "PUT" &&
				[
					"/setup-foundry-sync",
					"/add-channel-to-dataset-sync",
					"/foundry-sync",
				].includes(rest)) ||
			(method === "DELETE" && rest === "/foundry-sync")
		)
			return transaction(async () => {
				const c = accessible(await channel(gid(b), "channel_gid", true));
				if (!c) return missing();
				if (method === "DELETE")
					c.syncs = text(b.datasetRid)
						? c.syncs.filter((s) => s.datasetRid !== b.datasetRid)
						: [];
				else if (rest !== "/foundry-sync") {
					const datasetRid = text(b.datasetRid);
					if (!datasetRid || !isDataset(datasetRid)) return invalidArgument();
					if (rest === "/add-channel-to-dataset-sync") {
						const [existing] = await pg`select 1 from matrix_channels
							where (data->'syncs') @> ${[{ datasetRid }]}::jsonb limit 1`;
						if (!existing) return missing();
					}
					c.syncs = [
						...c.syncs.filter((s) => s.datasetRid !== b.datasetRid),
						{ ...b, channelGid: c.channelGid },
					];
				}
				if (method === "DELETE" || rest !== "/foundry-sync") await save(c);
				return json({ foundrySyncs: c.syncs, syncs: c.syncs });
			});
		if (
			method === "PUT" &&
			[
				"/archive-channel",
				"/audio-thread-active",
				"/enable-bot",
				"/disable-bot",
				"/enable-chat-integration",
				"/disable-chat-integration",
				"/invite-many",
				"/kick-many",
				"/join-channel",
				"/setup-aip-for-channel",
			].includes(rest)
		)
			return transaction(async () => {
				const found = await channel(
					gid(b) || room(b),
					gid(b) ? "channel_gid" : "room_id",
					true,
				);
				const open =
					rest === "/join-channel" &&
					found?.type === "CHANNEL" &&
					!found.archived &&
					(text(b.userId) || currentUser().id) === currentUser().id;
				const c = open ? found : accessible(found);
				if (!c) return missing();
				if (rest === "/archive-channel") c.archived = true;
				if (rest === "/audio-thread-active")
					c.audioThreadActive =
						typeof b.active === "boolean" ? b.active : Boolean(b.isActive);
				if (rest === "/enable-bot") {
					c.botEnabled = true;
					c.botUserId = text(b.botUserId) || "@bot:local";
				}
				if (rest === "/disable-bot") c.botEnabled = false;
				if (rest === "/setup-aip-for-channel") c.aipEnabled = true;
				if (
					rest === "/enable-chat-integration" ||
					rest === "/disable-chat-integration"
				) {
					const name = text(b.integrationName);
					if (!name || !(await integration(text(b.namespaceRid), name)))
						return missing();
					c.integrations =
						rest === "/enable-chat-integration"
							? [...new Set([...c.integrations, name])]
							: c.integrations.filter((v) => v !== name);
				}
				if (rest === "/invite-many")
					c.members = [
						...new Set([
							...c.members,
							...ids(b, "userIds", "multipassIds", "members"),
						]),
					];
				if (rest === "/kick-many")
					c.members = c.members.filter(
						(id) => !ids(b, "userIds", "multipassIds", "members").includes(id),
					);
				if (rest === "/join-channel")
					c.members = [
						...new Set([...c.members, text(b.userId) || currentUser().id]),
					];
				await save(c);
				return json(c);
			});
		return undefined;
	},
};

export const matrixCompanionAiFde: Service = {
	...matrixCompanion,
	name: "matrix-companion-ai-fde",
	prefix: "/ai-fde/api/gotham-matrix-service",
};

export default matrixCompanion;
