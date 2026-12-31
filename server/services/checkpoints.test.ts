import { afterAll, expect, test } from "bun:test";
import { pg } from "../db";
import { asCurrent, createUser } from "../lib/accounts";
import { currentUser, userContext } from "../lib/current-user";
import { org, resources } from "../lib/store";
import checkpoints from "./checkpoints";

type Config = { configRid: string };

const call = async (path: string, method = "POST", data?: unknown) => {
	const url = new URL(`http://localhost/checkpoints/api${path}`);
	const response = await checkpoints.handle({
		url,
		path: url.pathname,
		method,
		req: new Request(url, { method }),
		body: async () => data,
	});
	return response as Response;
};

const created: string[] = [];
const tag = `test-${crypto.randomUUID()}`;

afterAll(async () => {
	await pg`delete from checkpoint_configs where rid = any(${created}::text[])`;
	await pg`delete from checkpoint_records where record->>'justificationTag' = ${tag}`;
});

const createConfig = async (checkpointType: string, title: string) => {
	const response = await call(
		"/checkpoints/configuration/createConfigV3",
		"POST",
		{ config: { checkpointType, promptLanguage: { checkpointTitle: title } } },
	);
	const { checkpointConfig } = await response.json();
	created.push(checkpointConfig.configRid);
	return checkpointConfig;
};

const configCount = async (rid: string) =>
	(await pg`select 1 from checkpoint_configs where rid = ${rid}`).length;

test("reviewable orgs use the organizationRids shape", async () => {
	const response = await call("/checkpoints/getReviewableOrgs", "GET");
	expect(await response.json()).toEqual({ organizationRids: [org.rid] });
});

test("configs persist in postgres and read back by rid", async () => {
	const config = await createConfig(`${tag}-a`, "Alpha");
	const stored =
		await pg`select config from checkpoint_configs where rid = ${config.configRid}`;
	expect(stored[0].config.promptLanguage.checkpointTitle).toBe("Alpha");
	const read = await call(
		"/checkpoints/configuration/getConfigByRidV2",
		"POST",
		{ rid: config.configRid },
	);
	expect((await read.json()).checkpointConfig.configRid).toBe(config.configRid);
	const edited = await call("/checkpoints/configuration/editConfigV2", "POST", {
		rid: config.configRid,
		config: { promptLanguage: { checkpointTitle: "Renamed" } },
	});
	expect(edited.status).toBe(200);
	const reread = await call(
		"/checkpoints/configuration/getConfigByRid",
		"POST",
		{
			rid: config.configRid,
		},
	);
	expect(
		(await reread.json()).checkpointConfig.promptLanguage.checkpointTitle,
	).toBe("Renamed");
	await call("/checkpoints/configuration/editConfigV2", "POST", {
		rid: config.configRid,
		promptLanguage: { checkpointTitle: "Flat" },
	});
	const flat =
		await pg`select config from checkpoint_configs where rid = ${config.configRid}`;
	expect(flat[0].config.rid).toBeUndefined();
	expect(flat[0].config.promptLanguage.checkpointTitle).toBe("Flat");
	const missing = await call(
		"/checkpoints/configuration/getConfigByRidV2",
		"POST",
		{ rid: "ri.checkpoints.main.config.missing" },
	);
	expect(missing.status).toBe(404);
});

test("config listing filters by type and pages with a token", async () => {
	const type = `${tag}-list`;
	await createConfig(type, "B");
	await createConfig(type, "A");
	await createConfig(type, "C");
	const first = await (
		await call("/checkpoints/configuration/getAllConfigsV4", "POST", {
			checkpointType: type,
			maxPageSize: 2,
		})
	).json();
	expect(first.checkpointConfigs).toHaveLength(2);
	expect(first.pageToken).toBe("2");
	const second = await (
		await call("/checkpoints/configuration/getAllConfigsV4", "POST", {
			checkpointType: type,
			maxPageSize: 2,
			pageToken: first.pageToken,
		})
	).json();
	expect(second.checkpointConfigs).toHaveLength(1);
	expect(second.pageToken).toBeNull();
	const v5 = await (
		await call("/checkpoints/configuration/getConfigsV5", "POST", {
			checkpointType: type,
			checkpointedItems: [],
		})
	).json();
	expect(v5.checkpointConfigs).toHaveLength(3);
	expect(v5.classificationInferabilityStatus.uninferableClassifcation).toBe(
		"CBAC_NOT_ENABLED",
	);
});

test("batch get returns only the requested configs", async () => {
	const config = await createConfig(`${tag}-batch`, "Batch");
	await createConfig(`${tag}-batch`, "Other");
	const result = await (
		await call("/checkpoints/configuration/batchGetConfigsV5", "POST", {
			configRids: [config.configRid],
		})
	).json();
	expect(result.checkpointConfigs.map((c: Config) => c.configRid)).toEqual([
		config.configRid,
	]);
});

test("delete validates the whole list before removing", async () => {
	const config = await createConfig(`${tag}-delete`, "Gone");
	const bad = await call("/checkpoints/configuration/deleteConfigs", "POST", {
		configRids: [config.configRid, "ri.checkpoints.main.config.missing"],
	});
	expect(bad.status).toBe(404);
	expect(await configCount(config.configRid)).toBe(1);
	const ok = await call("/checkpoints/configuration/deleteConfigs", "POST", {
		configRids: [config.configRid],
	});
	expect(ok.status).toBe(204);
	expect(await configCount(config.configRid)).toBe(0);
});

test("checkpoint records persist for plain and challenge creation", async () => {
	const config = await createConfig(`${tag}-records`, "Records");
	const request = {
		organizationRid: org.rid,
		justifications: ["because"],
		checkpointedItemIds: ["a"],
		type: "COMPASS_IMPORT",
		checkpointConfigRid: config.configRid,
		justificationTag: tag,
	};
	const plain = await (
		await call("/checkpoints/createCheckpoints", "POST", {
			createCheckpointRequests: [request],
		})
	).json();
	expect(plain.checkpoints).toHaveLength(1);
	expect(plain.checkpoints[0].checkpointRid).toStartWith(
		"ri.checkpoints.main.checkpoint.",
	);
	const withChallenge = await (
		await call("/checkpoints/createCheckpointsWithChallenge", "POST", {
			challengeId: "c1",
			createCheckpointsRequest: {
				createCheckpointRequests: [request, request],
			},
		})
	).json();
	expect(withChallenge.checkpoints).toHaveLength(2);
	const empty = await (
		await call("/checkpoints/createCheckpointsWithChallenge", "POST", {
			challengeId: "c1",
			createCheckpointsRequest: null,
		})
	).json();
	expect(empty.checkpoints).toEqual([]);
	const stored =
		await pg`select count(*)::int as n from checkpoint_records where record->>'justificationTag' = ${tag}`;
	expect(stored[0].n).toBe(3);
	const unknown = await call("/checkpoints/createCheckpoints", "POST", {
		createCheckpointRequests: [{ ...request, checkpointConfigRid: "missing" }],
	});
	expect(unknown.status).toBe(404);
	const malformed = await call("/checkpoints/createCheckpoints", "POST", {
		createCheckpointRequests: "nope",
	});
	expect(malformed.status).toBe(400);
});

test("reauthentication completes after password verification and for passkey-only accounts", async () => {
	const id = crypto.randomUUID();
	const name = `reauth-${crypto.randomUUID().slice(0, 8)}`;
	const user = await createUser({ username: name, password: "correct horse" });
	const other = await createUser({
		username: `${name}-b`,
		password: "battery staple",
	});
	const as = <T>(who: typeof user, fn: () => Promise<T>, session = true) =>
		userContext.run(
			{ ...asCurrent(who), sessionId: session ? `${tag}-session` : undefined },
			fn,
		);
	const status = async (who = user) =>
		(
			await as(who, () =>
				call(
					`/checkpoints/reauthentication/isComplete?reauthenticationId=${id}`,
					"GET",
				),
			)
		).json();
	const complete = (password?: unknown, who = user, cross = false) =>
		as(who, async () => {
			const url = new URL(
				`http://localhost/checkpoints/api/checkpoints/reauthentication/complete/${id}`,
			);
			return (await checkpoints.handle({
				url,
				path: url.pathname,
				method: "POST",
				req: new Request(url, {
					method: "POST",
					headers: cross ? { origin: "http://evil.example" } : {},
				}),
				body: async () => ({ password }),
			})) as Response;
		});

	expect(await status()).toEqual({ isComplete: false });
	const plain = await as(user, () =>
		call(`/checkpoints/reauthentication/complete/${id}`, "GET"),
	);
	expect(plain.status).toBe(401);
	expect(await status()).toEqual({ isComplete: false });
	expect((await complete("wrong password")).status).toBe(401);
	expect((await complete(undefined)).status).toBe(401);
	expect((await complete("correct horse", user, true)).status).toBe(403);
	expect((await complete("battery staple")).status).toBe(401);
	expect(await status()).toEqual({ isComplete: false });
	const noSession = await as(
		user,
		() => call(`/checkpoints/reauthentication/complete/${id}`, "GET"),
		false,
	);
	expect(noSession.status).toBe(403);
	expect((await complete("correct horse")).status).toBe(204);
	expect(await status()).toEqual({ isComplete: true });
	expect(await status(other)).toEqual({ isComplete: false });
	expect((await complete("battery staple", other)).status).toBe(403);

	const passkeyOnly = await createUser({
		username: `${name}-passkey`,
		password: "temporary passkey seed",
	});
	await pg`delete from password_credentials where user_id = ${passkeyOnly.id}`;
	await pg`insert into passkey_credentials (id, user_id, public_key, counter, transports, name)
		values (${`pk-${crypto.randomUUID()}`}, ${passkeyOnly.id}, ${Buffer.from("pk")}, 0, ${["internal"]}, ${"Passkey"})`;
	const passkeyId = crypto.randomUUID();
	expect(
		await as(passkeyOnly, async () =>
			(
				await call(
					`/checkpoints/reauthentication/isComplete?reauthenticationId=${passkeyId}`,
					"GET",
				)
			).json(),
		),
	).toEqual({ isComplete: false });
	expect(
		(
			await as(passkeyOnly, () =>
				call(`/checkpoints/reauthentication/complete/${passkeyId}`, "GET"),
			)
		).status,
	).toBe(204);
	expect(
		await as(passkeyOnly, async () =>
			(
				await call(
					`/checkpoints/reauthentication/isComplete?reauthenticationId=${passkeyId}`,
					"GET",
				)
			).json(),
		),
	).toEqual({ isComplete: true });
	const repeat = await as(user, () =>
		call(`/checkpoints/reauthentication/complete/${id}`, "GET"),
	);
	expect(repeat.status).toBe(204);
	const malformed = await as(user, () =>
		call("/checkpoints/reauthentication/complete/not-a-uuid", "GET"),
	);
	expect(malformed.status).toBe(400);
	await pg`delete from checkpoint_reauthentications where reauthentication_id = ${id}`;
});

test("repeated wrong passwords lock reauthentication", async () => {
	const name = `lock-${crypto.randomUUID().slice(0, 8)}`;
	const user = await createUser({ username: name, password: "correct horse" });
	const id = crypto.randomUUID();
	const attempt = (password: string) =>
		userContext.run(
			{ ...asCurrent(user), sessionId: `${tag}-lock` },
			async () => {
				const url = new URL(
					`http://localhost/checkpoints/api/checkpoints/reauthentication/complete/${id}`,
				);
				return (await checkpoints.handle({
					url,
					path: url.pathname,
					method: "POST",
					req: new Request(url, { method: "POST" }),
					body: async () => ({ password }),
				})) as Response;
			},
		);
	for (let i = 0; i < 5; i++)
		expect((await attempt("nope nope")).status).toBe(401);
	expect((await attempt("nope nope")).status).toBe(429);
	expect((await attempt("correct horse")).status).toBe(429);
});

const makeConfig = async (config: Record<string, unknown>) => {
	const response = await call(
		"/checkpoints/configuration/createConfigV3",
		"POST",
		{ config },
	);
	const { checkpointConfig } = await response.json();
	created.push(checkpointConfig.configRid);
	return checkpointConfig as Config;
};

const rids = (page: { checkpointConfigs: Config[] }) =>
	page.checkpointConfigs.map((config) => config.configRid);

test("config lists filter by scopeRid and checkpointedItem", async () => {
	const type = `${tag}-scope`;
	const inOrg = await makeConfig({
		checkpointType: { typeInSet: [type] },
		promptLanguage: { checkpointTitle: "Org" },
	});
	const inNamespace = await makeConfig({
		checkpointType: { typeInSet: [type] },
		scopeRid: {
			type: "namespaceRid",
			namespaceRid: "ri.compass.main.folder.ns",
		},
		promptLanguage: { checkpointTitle: "Namespace" },
	});
	const forMarking = await makeConfig({
		checkpointType: { typeInSet: [type] },
		matchers: [
			{
				matcherType: "INCLUDE",
				resourceMatcher: {
					type: "markingMatcher",
					markingMatcher: { markingId: "m-1" },
				},
			},
		],
		promptLanguage: { checkpointTitle: "Marking" },
	});
	const excluded = await makeConfig({
		checkpointType: { typeInSet: [type] },
		matchers: [
			{
				matcherType: "INCLUDE",
				resourceMatcher: {
					type: "compassMatcher",
					compassMatcher: { resourceRid: "ri.compass.main.folder.root" },
				},
			},
			{
				matcherType: "EXCLUDE",
				resourceMatcher: {
					type: "compassMatcher",
					compassMatcher: { resourceRid: "ri.compass.main.folder.skipped" },
				},
			},
		],
		promptLanguage: { checkpointTitle: "Excluded" },
	});
	const list = async (extra: Record<string, unknown>) =>
		rids(
			await (
				await call("/checkpoints/configuration/getAllConfigsV4", "POST", {
					checkpointType: type,
					...extra,
				})
			).json(),
		);

	const orgScoped = await list({
		scopeRid: { type: "organizationRid", organizationRid: org.rid },
	});
	expect(orgScoped).toContain(inOrg.configRid);
	expect(orgScoped).not.toContain(inNamespace.configRid);
	expect(
		await list({
			scopeRid: {
				type: "namespaceRid",
				namespaceRid: "ri.compass.main.folder.ns",
			},
		}),
	).toEqual([inNamespace.configRid]);
	expect((await list({})).sort()).toEqual(
		[inOrg, inNamespace, forMarking, excluded].map((c) => c.configRid).sort(),
	);

	const byMarking = await list({
		checkpointedItem: {
			type: "checkpointedMarkingId",
			checkpointedMarkingId: "m-1",
		},
	});
	expect(byMarking.sort()).toEqual(
		[inOrg, inNamespace, forMarking].map((c) => c.configRid).sort(),
	);
	const byOtherMarking = await list({
		checkpointedItem: {
			type: "checkpointedMarkingId",
			checkpointedMarkingId: "m-2",
		},
	});
	expect(byOtherMarking.sort()).toEqual(
		[inOrg, inNamespace].map((c) => c.configRid).sort(),
	);
	const byResource = await list({
		checkpointedItem: {
			type: "checkpointedResourceRid",
			checkpointedResourceRid: "ri.compass.main.folder.root",
		},
	});
	expect(byResource.sort()).toEqual(
		[inOrg, inNamespace, excluded].map((c) => c.configRid).sort(),
	);
	const skipped = await list({
		checkpointedItem: {
			type: "checkpointedResourceRid",
			checkpointedResourceRid: "ri.compass.main.folder.skipped",
		},
	});
	expect(skipped.sort()).toEqual(
		[inOrg, inNamespace].map((c) => c.configRid).sort(),
	);

	const v5 = await (
		await call("/checkpoints/configuration/getConfigsV5", "POST", {
			checkpointType: type,
			checkpointedItems: [
				{
					checkpointedItemId: {
						type: "checkpointedMarkingId",
						checkpointedMarkingId: "m-1",
					},
				},
			],
		})
	).json();
	expect(rids(v5).sort()).toEqual(
		[inOrg, inNamespace, forMarking].map((c) => c.configRid).sort(),
	);
});

test("record search applies the client's tagged filters", async () => {
	const searchTag = `${tag}-records-search`;
	const config = await makeConfig({
		checkpointType: `${tag}-search`,
		promptLanguage: { checkpointTitle: "Search" },
	});
	const item = (id: string) => ({
		type: "checkpointedResourceRid",
		checkpointedResourceRid: id,
	});
	const request = (type: string, id: string) => ({
		organizationRid: org.rid,
		justifications: ["why"],
		checkpointedItemIds: [item(id)],
		type,
		checkpointConfigRid: config.configRid,
		justificationTag: searchTag,
	});
	const first = await (
		await call("/checkpoints/createCheckpoints", "POST", {
			createCheckpointRequests: [
				request(`${tag}-A`, "ri.x.1"),
				request(`${tag}-B`, "ri.x.2"),
			],
		})
	).json();
	const second = await (
		await call("/checkpoints/createCheckpoints", "POST", {
			createCheckpointRequests: [request(`${tag}-A`, "ri.x.3")],
		})
	).json();
	const [a1, b1] = first.checkpoints;
	const [a2] = second.checkpoints;
	expect(a1.interactionRid).toBe(b1.interactionRid);
	expect(a1.interactionRid).not.toBe(a2.interactionRid);

	const search = async (
		filters: unknown[],
		path = "/checkpoints/getAll",
		extra: Record<string, unknown> = {},
	) => {
		const response = await call(path, "POST", { filters, ...extra });
		expect(response.status).toBe(200);
		const page = await response.json();
		return page.checkpoints
			.filter(
				(c: { justificationTag?: string }) => c.justificationTag === searchTag,
			)
			.map((c: { checkpointRid: string }) => c.checkpointRid)
			.sort();
	};
	const all = [a1, b1, a2].map((c) => c.checkpointRid).sort();
	expect(await search([])).toEqual(all);
	expect(
		await search([
			{ type: "checkpointType", checkpointType: { types: [`${tag}-A`] } },
		]),
	).toEqual([a1, a2].map((c) => c.checkpointRid).sort());
	expect(
		await search(
			[
				{
					type: "checkpointedItem",
					checkpointedItem: { checkpointedItemIds: [item("ri.x.2")] },
				},
			],
			"/checkpoints/searchRecords",
		),
	).toEqual([b1.checkpointRid]);
	expect(
		await search([
			{
				type: "interactionRid",
				interactionRid: { rids: [a2.interactionRid] },
			},
		]),
	).toEqual([a2.checkpointRid]);
	expect(
		await search([
			{ type: "organization", organization: { organizationRids: [org.rid] } },
			{ type: "actingUser", actingUser: { userIds: ["nobody"] } },
		]),
	).toEqual([]);
	expect(
		await search([
			{
				type: "organization",
				organization: { organizationRids: [org.rid] },
			},
			{
				type: "timestamp",
				timestamp: {
					startTime: new Date(Date.now() - 60_000).toISOString(),
					endTime: new Date(Date.now() + 60_000).toISOString(),
				},
			},
		]),
	).toEqual(all);
	expect(
		await search([
			{
				type: "timestamp",
				timestamp: { startTime: new Date(Date.now() + 60_000).toISOString() },
			},
		]),
	).toEqual([]);
	expect(
		await search([], "/checkpoints/getRecords", {
			checkpointRids: [a2.checkpointRid],
		}),
	).toEqual([a2.checkpointRid]);
	const bad = await call("/checkpoints/getAll", "POST", {
		filters: [{ type: "mystery" }],
	});
	expect(bad.status).toBe(400);
});

test("record ttl reports the configured retention and expires old records", async () => {
	const saved = process.env.FOSSANTIR_CHECKPOINT_RECORD_TTL_SECONDS;
	const ttlTag = `${tag}-ttl`;
	try {
		delete process.env.FOSSANTIR_CHECKPOINT_RECORD_TTL_SECONDS;
		expect(
			await (await call("/checkpoints/getIndexedRecordsTtl", "GET")).json(),
		).toBeNull();
		const make = async () =>
			(
				await (
					await call("/checkpoints/createCheckpoints", "POST", {
						createCheckpointRequests: [
							{
								organizationRid: org.rid,
								justifications: ["why"],
								checkpointedItemIds: [],
								type: ttlTag,
								justificationTag: ttlTag,
							},
						],
					})
				).json()
			).checkpoints[0].checkpointRid as string;
		const old = await make();
		const fresh = await make();
		await pg`update checkpoint_records set created_at = now() - interval '2 hours' where rid = ${old}`;
		const listed = async () =>
			(
				await (
					await call("/checkpoints/getAll", "POST", { filters: [] })
				).json()
			).checkpoints
				.filter((c: { type?: string }) => c.type === ttlTag)
				.map((c: { checkpointRid: string }) => c.checkpointRid);
		expect((await listed()).sort()).toEqual([old, fresh].sort());

		process.env.FOSSANTIR_CHECKPOINT_RECORD_TTL_SECONDS = "3600";
		expect(
			await (await call("/checkpoints/getIndexedRecordsTtl", "GET")).json(),
		).toBe("PT3600S");
		expect(await listed()).toEqual([fresh]);
		const rows =
			await pg`select count(*)::int as n from checkpoint_records where rid = ${old}`;
		expect(rows[0].n).toBe(0);
	} finally {
		if (saved === undefined)
			delete process.env.FOSSANTIR_CHECKPOINT_RECORD_TTL_SECONDS;
		else process.env.FOSSANTIR_CHECKPOINT_RECORD_TTL_SECONDS = saved;
		await pg`delete from checkpoint_records where record->>'justificationTag' = ${ttlTag}`;
	}
});

test("scopes for config operations list the organization and configured namespaces", async () => {
	const before = await (
		await call("/checkpoints/getScopesForConfigOperations")
	).json();
	expect(before.scopes[0]).toEqual({
		scopeRid: { type: "organizationRid", organizationRid: org.rid },
		displayName: org.name,
	});
	const namespace = `ri.compass.main.folder.scope-${crypto.randomUUID()}`;
	await makeConfig({
		checkpointType: `${tag}-scopes`,
		scopeRid: { type: "namespaceRid", namespaceRid: namespace },
		promptLanguage: { checkpointTitle: "Scoped" },
	});
	const after = await (
		await call("/checkpoints/getScopesForConfigOperations")
	).json();
	expect(after.scopes.length).toBe(before.scopes.length + 1);
	expect(
		after.scopes.map((s: { scopeRid: unknown }) => s.scopeRid),
	).toContainEqual({
		type: "namespaceRid",
		namespaceRid: namespace,
	});
});

test("config migrations assign the organization scope to unscoped configs", async () => {
	const plain = await makeConfig({
		checkpointType: `${tag}-migrate`,
		promptLanguage: { checkpointTitle: "Plain" },
	});
	const login = await makeConfig({
		checkpointType: `${tag}-login-migrate`,
		promptLanguage: { checkpointTitle: "Login" },
	});
	const scopeOf = async (rid: string) =>
		(
			await pg`select config->'scopeRid' as scope from checkpoint_configs where rid = ${rid}`
		)[0].scope;
	expect(await scopeOf(plain.configRid)).toBeNull();

	const wrongOrg = await call(
		"/checkpoints/configuration/runMigration",
		"POST",
		{
			organizationRid: "ri.multipass..organization.nope",
		},
	);
	expect(wrongOrg.status).toBe(404);

	const loginRun = await call(
		"/checkpoints/configuration/runLoginMigration",
		"POST",
		{
			organizationRid: org.rid,
		},
	);
	expect(loginRun.status).toBe(204);
	expect(await scopeOf(login.configRid)).toEqual({
		type: "organizationRid",
		organizationRid: org.rid,
	});
	expect(await scopeOf(plain.configRid)).toBeNull();

	const run = await call("/checkpoints/configuration/runMigration", "POST", {
		organizationRid: org.rid,
	});
	expect(run.status).toBe(204);
	expect(await scopeOf(plain.configRid)).toEqual({
		type: "organizationRid",
		organizationRid: org.rid,
	});
	const again = await call(
		"/checkpoints/configuration/runMigration",
		"POST",
		{},
	);
	expect(again.status).toBe(204);
});

test("typeSpecs endpoints return all checkpoint type specifications", async () => {
	const v1 = await (
		await call("/checkpoints/typeSpecs/getAllTypeSpecs", "GET")
	).json();
	const v2 = await (
		await call("/checkpoints/typeSpecs/getAllTypeSpecsV2", "GET")
	).json();
	expect(v1.types.LOGIN).toMatchObject({
		type: "LOGIN",
		compatibleScopes: ["USER_SCOPED"],
	});
	expect(v2.types.COMPASS_EXPORT).toMatchObject({
		type: "COMPASS_EXPORT",
		supportsFrequencyConfiguration: true,
	});
	expect(Object.keys(v2.types).length).toBeGreaterThanOrEqual(100);
});


test("justification specs are enforced on creation and export", async () => {
	const response = await call(
		"/checkpoints/configuration/createConfigV3",
		"POST",
		{
			config: {
				checkpointType: "COMPASS_EXPORT",
				promptLanguage: { checkpointTitle: "Justify" },
				justificationSpecs: [
					{ type: "responseJustificationSpec", responseJustificationSpec: {} },
					{
						type: "acknowledgementJustificationSpec",
						acknowledgementJustificationSpec: {},
					},
				],
			},
		},
	);
	const { checkpointConfig } = await response.json();
	created.push(checkpointConfig.configRid);
	const resourceRid = `ri.compass.main.folder.${crypto.randomUUID()}`;
	resources.push({ rid: resourceRid, name: "justify", type: "folder" } as never);
	const item = {
		type: "checkpointedResourceRid",
		checkpointedResourceRid: resourceRid,
	};
	const check = async () =>
		(
			await (
				await call("/checkpoints/export/checkExport", "POST", {
					checkpointType: "COMPASS_EXPORT",
					exportedResourceRid: resourceRid,
				})
			).json()
		).exportCheckResult;
	const before = await check();
	expect(before.type).toBe("missingJustificationResult");
	expect(before.missingJustificationResult.checkpointConfigRids).toEqual([
		checkpointConfig.configRid,
	]);
	const request = (justifications: unknown[]) =>
		call("/checkpoints/createCheckpointsWithChallenge", "POST", {
			challengeId: "c",
			createCheckpointsRequest: {
				createCheckpointRequests: [
					{
						organizationRid: org.rid,
						justifications,
						checkpointedItemIds: [item],
						type: "COMPASS_EXPORT",
						checkpointConfigRid: checkpointConfig.configRid,
						justificationTag: tag,
					},
				],
			},
		});
	const ack = {
		type: "acknowledgementCheckpointJustification",
		acknowledgementCheckpointJustification: { prompt: "p", title: "t" },
	};
	const blank = await request([
		ack,
		{
			type: "responseCheckpointJustification",
			responseCheckpointJustification: { response: "  " },
		},
	]);
	expect(blank.status).toBe(400);
	expect((await blank.json()).errorName).toBe(
		"CheckpointsServiceV1:InvalidJustification",
	);
	expect((await request([])).status).toBe(400);
	expect((await check()).type).toBe("missingJustificationResult");
	const good = await request([
		ack,
		{
			type: "responseCheckpointJustification",
			responseCheckpointJustification: { response: "quarterly report" },
		},
	]);
	expect(good.status).toBe(200);
	expect((await check()).type).toBe("allowedResult");
	resources.splice(
		resources.findIndex((x) => x.rid === resourceRid),
		1,
	);
});

test("reauthentication justification needs a completed reauthentication", async () => {
	const response = await call(
		"/checkpoints/configuration/createConfigV3",
		"POST",
		{
			config: {
				checkpointType: "COMPASS_IMPORT",
				promptLanguage: { checkpointTitle: "Reauth" },
				justificationSpecs: [
					{
						type: "reauthenticationJustificationSpec",
						reauthenticationJustificationSpec: { redirectUri: "x" },
					},
				],
			},
		},
	);
	const { checkpointConfig } = await response.json();
	created.push(checkpointConfig.configRid);
	const id = crypto.randomUUID();
	const create = () =>
		call("/checkpoints/createCheckpoints", "POST", {
			createCheckpointRequests: [
				{
					justifications: [
						{
							type: "reauthenticationCheckpointJustification",
							reauthenticationCheckpointJustification: {
								reauthenticationId: id,
							},
						},
					],
					checkpointedItemIds: [],
					type: "COMPASS_IMPORT",
					checkpointConfigRid: checkpointConfig.configRid,
					justificationTag: tag,
				},
			],
		});
	expect((await create()).status).toBe(400);
	await pg`insert into checkpoint_reauthentications (reauthentication_id, user_id) values (${id}, ${currentUser().id})`;
	expect((await create()).status).toBe(200);
	await pg`delete from checkpoint_reauthentications where reauthentication_id = ${id}`;
});
