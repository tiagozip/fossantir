import { expect, test } from "bun:test";
import { pg } from "../db";
import { byRid } from "../lib/store";
import artifacts, {
	artifactsSearch,
	issueToken,
	packageNames,
	tokenValid,
} from "../services/artifacts";
import { resolveQuery } from "../services/graphql-gateway";

const call = async (
	service: typeof artifacts,
	method: string,
	path: string,
	value?: unknown,
	init: RequestInit = {},
) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		...init,
		body:
			init.body ??
			(value === undefined || method === "GET"
				? undefined
				: JSON.stringify(value)),
	});
	const response = await service.handle({
		req,
		url,
		path: url.pathname,
		method,
		body: async () => value ?? {},
	});
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

const rawApi = (
	method: string,
	suffix: string,
	value?: unknown,
	init?: RequestInit,
) => call(artifacts, method, `/artifacts/api${suffix}`, value, init);

const api = async (
	method: string,
	suffix: string,
	value?: unknown,
	init: RequestInit = {},
) => {
	const target = suffix.match(
		/^\/repositories\/([^/]+)\/contents\/release\/(conda|pypi|maven|npm)\//,
	);
	if (method === "GET" || !target || suffix.includes("/recall/"))
		return rawApi(method, suffix, value, init);
	const { token } = await (
		await rawApi("GET", `/repositories/${target[1]}/${target[2]}/token`)
	).json();
	return rawApi(method, suffix, value, {
		...init,
		headers: { ...init.headers, "x-artifacts-token": token },
	});
};

const create = async (
	name: string,
	parentCompassRid = "ri.compass.main.folder.proj-demo",
) =>
	api("PUT", "/repositories", {
		name,
		parentCompassRid,
		markings: [],
		classifications: [],
	});

test("artifacts creates repositories as compass resources and rejects bad input", async () => {
	const name = `repo-${crypto.randomUUID().slice(0, 8)}`;
	const created = await create(name);
	expect(created.status).toBe(200);
	const { artifactsRepositoryRid: rid } = await created.json();
	expect(rid).toMatch(/^ri\.artifacts\.main\.repository\./);
	const resource = byRid(rid);
	expect(resource?.type).toBe("artifacts-repository");
	expect(resource?.parent).toBe("ri.compass.main.folder.proj-demo");
	expect(resource?.name).toBe(name);

	expect((await create(name.toUpperCase())).status).toBe(409);
	expect((await create("   ")).status).toBe(400);
	expect(
		(await create(`${name}-x`, "ri.compass.main.folder.missing")).status,
	).toBe(404);

	const repository = await (await api("GET", `/repositories/${rid}`)).json();
	expect(repository).toEqual({ rid, type: "LOCAL", backingRepositoryRids: [] });
	expect(
		(await api("GET", "/repositories/ri.artifacts.main.repository.nope"))
			.status,
	).toBe(404);

	const listed = await (
		await api("POST", "/repositories", [
			rid,
			"ri.artifacts.main.repository.nope",
		])
	).json();
	expect(listed.map((item: { rid: string }) => item.rid)).toEqual([rid]);

	const token = await (
		await api("GET", `/repositories/${rid}/CONDA/token`)
	).json();
	expect(typeof token.token).toBe("string");
	expect(token.token.length).toBeGreaterThan(16);

	expect((await api("DELETE", `/repositories/${rid}`)).status).toBe(200);
	expect(byRid(rid)).toBeUndefined();
	expect((await api("GET", `/repositories/${rid}`)).status).toBe(404);
	expect((await api("DELETE", `/repositories/${rid}`)).status).toBe(404);
});

test("artifacts updates and appends backing repositories in the client's body shape", async () => {
	const { artifactsRepositoryRid: rid } = await (
		await create(`back-${crypto.randomUUID().slice(0, 8)}`)
	).json();
	const backing = async () =>
		(await (await api("GET", `/repositories/${rid}`)).json())
			.backingRepositoryRids as string[];

	const a = "ri.artifacts.main.repository.backing-a";
	const b = "ri.artifacts.main.repository.backing-b";
	const c = "ri.artifacts.main.repository.backing-c";

	expect(
		(
			await api("POST", `/repositories/${rid}/updateBacking`, {
				backingRepositories: [{ rid: a }, { rid: b }],
			})
		).status,
	).toBe(200);
	expect(await backing()).toEqual([a, b]);

	expect(
		(
			await api("POST", `/repositories/${rid}/appendBacking`, {
				backingRepositories: [{ rid: b }, { rid: c }],
			})
		).status,
	).toBe(200);
	expect(await backing()).toEqual([a, b, c]);

	await api("POST", `/repositories/${rid}/updateBacking`, {
		backingRepositories: [],
	});
	expect(await backing()).toEqual([]);

	await api("POST", `/repositories/${rid}/updateBacking`, { backingRepositoryRids: [a] });
	expect(await backing()).toEqual([a]);
	await api("POST", `/repositories/${rid}/updateBacking`, [b]);
	expect(await backing()).toEqual([b]);

	expect(
		(
			await api(
				"POST",
				"/repositories/ri.artifacts.main.repository.nope/updateBacking",
				{ backingRepositories: [] },
			)
		).status,
	).toBe(404);

	expect(
		await (
			await api("GET", `/repositories/${rid}/backingRepositoriesWithTransitives`)
		).json(),
	).toEqual([b]);

	await api("DELETE", `/repositories/${rid}`);
});

test("artifacts static read-only backing endpoints answer without a screen", async () => {
	const { artifactsRepositoryRid: rid } = await (
		await create(`static-${crypto.randomUUID().slice(0, 8)}`)
	).json();
	expect(
		await (
			await api("GET", `/repositories/${rid}/1.0.0/prefetchStatus`)
		).json(),
	).toEqual({ status: "COMPLETE" });
	expect(await (await api("GET", `/repositories/${rid}/remote`)).json()).toEqual(
		{ repositories: [] },
	);
	expect(
		await (
			await api(
				"GET",
				`/repositories/${rid}/restrictedBackingRepositoriesAndProxies`,
			)
		).json(),
	).toEqual({ repositories: [], proxies: [] });
	expect(await (await api("GET", "/repositories/remote")).json()).toEqual({
		repositories: [],
	});
	await api("DELETE", `/repositories/${rid}`);
});

test("artifacts experimental namespace config and ids-to-delete are stable stubs", async () => {
	const config = await (
		await api("GET", "/experimental-namespace-config")
	).json();
	expect(config.rid).toMatch(/^ri\.artifacts\.main\.namespace\./);
	expect(config.security).toEqual({ markings: [], classificationString: "" });

	const deletion = await (
		await api("PUT", "/ids-to-delete", ["one", "two"])
	).json();
	expect(deletion).toEqual({ artifactIds: [], requested: ["one", "two"] });
});

test("artifacts publishes, indexes, searches and recalls packages", async () => {
	const { artifactsRepositoryRid: rid } = await (
		await create(`pkg-${crypto.randomUUID().slice(0, 8)}`)
	).json();
	const contents = `/repositories/${rid}/contents/release`;
	const overview = async () =>
		Object.fromEntries(
			(
				await (
					await call(
						artifactsSearch,
						"GET",
						`/foundry-search/api/artifacts/v0/${rid}/overview`,
					)
				).json()
			).layouts.map((item: { layout: string; totalArtifacts: number }) => [
				item.layout,
				item.totalArtifacts,
			]),
		);
	expect(await overview()).toEqual({
		conda: 0,
		pypi: 0,
		docker: 0,
		maven: 0,
		npm: 0,
	});

	const conda = "linux-64/scikit-learn-1.4.2-py311_0.tar.bz2";
	const put = await api("PUT", `${contents}/conda/${conda}`, undefined, {
		body: "conda-bytes",
		headers: { "content-type": "application/octet-stream" },
	});
	expect(await put.json()).toEqual({ rid, path: conda, sizeBytes: 11 });
	await api(
		"PUT",
		`${contents}/maven/com/acme/util/2.1.0/util-2.1.0.jar`,
		undefined,
		{
			body: "jar",
		},
	);
	await api(
		"PUT",
		`${contents}/maven/com/acme/util/2.1.0/util-2.1.0.jar.sha1`,
		undefined,
		{
			body: "abc",
		},
	);
	await api("PUT", `${contents}/npm/@acme%2fwidgets`, {
		name: "@acme/widgets",
		versions: { "1.0.0": { name: "@acme/widgets", version: "1.0.0" } },
		"dist-tags": { latest: "1.0.0" },
		_attachments: {
			"widgets-1.0.0.tgz": {
				content_type: "application/octet-stream",
				data: Buffer.from("tarball").toString("base64"),
			},
		},
	});
	const form = new FormData();
	form.set("content", new File(["wheel"], "tool-0.3.1-py3-none-any.whl"));
	expect(
		(await api("POST", `${contents}/pypi/`, undefined, { body: form })).status,
	).toBe(200);

	expect(await overview()).toEqual({
		conda: 1,
		pypi: 1,
		docker: 0,
		maven: 1,
		npm: 1,
	});
	expect(packageNames(rid, "CONDA", "learn")).toEqual([
		{ name: "scikit-learn", group: null },
	]);
	expect(packageNames(rid, "MAVEN")).toEqual([
		{ name: "util", group: "com.acme" },
	]);
	expect(packageNames(rid, "PYPI")).toEqual([{ name: "tool", group: null }]);
	expect(packageNames(rid, "NPM")).toEqual([
		{ name: "@acme/widgets", group: null },
	]);

	const names = async (searchType: string, name: string) =>
		(
			await (
				await call(
					artifactsSearch,
					"POST",
					"/foundry-search/api/artifacts/v0/search-names",
					{
						repositoryRid: rid,
						searchType,
						name,
					},
				)
			).json()
		).names;
	expect(await names("CONDA", "scikit")).toEqual([
		{ type: "conda", conda: { name: "scikit-learn" } },
	]);
	expect(await names("MAVEN", "util")).toEqual([
		{ type: "maven", maven: { group: "com.acme", name: "util" } },
	]);
	expect(await names("CONDA", "nothing")).toEqual([]);

	const download = await api("GET", `${contents}/conda/${conda}`);
	expect(await download.text()).toBe("conda-bytes");
	expect(
		(await api("GET", `${contents}/npm/@acme%2fwidgets/-/widgets-1.0.0.tgz`))
			.status,
	).toBe(200);
	const packument = await (
		await api("GET", `${contents}/npm/@acme%2fwidgets`)
	).json();
	expect(Object.keys(packument.versions)).toEqual(["1.0.0"]);
	expect(
		(await api("GET", `${contents}/conda/linux-64/missing-1.0-0.tar.bz2`))
			.status,
	).toBe(404);

	expect(await (await api("GET", `${contents}/recall/conda`)).json()).toEqual({
		recalls: {},
	});
	expect(
		(
			await api("POST", `${contents}/recall/conda/recall`, {
				packages: ["linux-64/nope-1.0-0.tar.bz2"],
				reason: "x",
			})
		).status,
	).toBe(404);
	await api("POST", `${contents}/recall/conda/recall`, {
		packages: [conda],
		reason: "broken build",
	});
	const recalls = await (await api("GET", `${contents}/recall/conda`)).json();
	expect(recalls.recalls[conda].reason).toBe("broken build");
	await api("POST", `${contents}/recall/conda/unrecall`, { packages: [conda] });
	expect(await (await api("GET", `${contents}/recall/conda`)).json()).toEqual({
		recalls: {},
	});

	await api("DELETE", `${contents}/conda/${conda}`);
	expect((await api("GET", `${contents}/conda/${conda}`)).status).toBe(404);
	expect((await overview()).conda).toBe(0);

	await api("DELETE", `/repositories/${rid}`);
	expect(packageNames(rid, "MAVEN")).toEqual([]);
});

test("artifacts keeps serving file downloads for narrative images", async () => {
	const rid = "ri.compass.main.folder.proj-demo";
	const files = `/repositories/${rid}/contents/release/files`;
	const png = await api("GET", `${files}/missing.png`);
	expect(png.headers.get("content-type")).toBe("image/png");
	expect((await png.arrayBuffer()).byteLength).toBeGreaterThan(10);
	expect(await (await api("GET", `${files}/missing.json`)).json()).toEqual({});
	const name = `${crypto.randomUUID().slice(0, 8)}.txt`;
	await api("PUT", `${files}/${name}`, undefined, {
		body: "stored",
		headers: { "content-type": "text/plain" },
	});
	expect(await (await api("GET", `${files}/${name}`)).text()).toBe("stored");
	const listed = await (await api("GET", files)).json();
	expect(listed.some((item: { path: string }) => item.path === name)).toBe(
		true,
	);
	await api("DELETE", `${files}/${name}`);
	expect((await api("GET", `${files}/${name}`)).status).toBe(404);
});

test("artifacts exposes repositories and package names through graphql", async () => {
	const name = `gql-${crypto.randomUUID().slice(0, 8)}`;
	const { artifactsRepositoryRid: rid } = await (await create(name)).json();
	await api(
		"PUT",
		`/repositories/${rid}/contents/release/conda/noarch/skeleton-0.1-0.tar.bz2`,
		undefined,
		{
			body: "x",
		},
	);
	const data = resolveQuery(
		`query Q($rid: RID!) {
			artifactsRepository(repositoryRid: $rid) {
				_id
				... on LocalArtifactsRepository {
					resourceMetadata { name _id }
					backingRepositoryRids
					permissions { canManage }
				}
			}
			artifactsPackageNames(layoutType: CONDA, repositoryRid: $rid, searchTerm: "ske") {
				layout
				name
			}
		}`,
		{ rid },
	) as {
		artifactsRepository: {
			__typename: string;
			resourceMetadata: { name: string };
			backingRepositoryRids: string[];
			permissions: { canManage: boolean };
		};
		artifactsPackageNames: unknown[];
	};
	expect(data.artifactsRepository.__typename).toBe("LocalArtifactsRepository");
	expect(data.artifactsRepository.resourceMetadata.name).toBe(name);
	expect(data.artifactsRepository.backingRepositoryRids).toEqual([]);
	expect(data.artifactsRepository.permissions.canManage).toBe(true);
	expect(data.artifactsPackageNames).toEqual([
		expect.objectContaining({ layout: "CONDA", name: "skeleton" }),
	]);
	await api("DELETE", `/repositories/${rid}`);
});

test("artifacts rejects package writes to unknown repositories and changes the recall hash on recall", async () => {
	const missing = "ri.artifacts.main.repository.missing-ver5";
	expect(
		(
			await api(
				"PUT",
				`/repositories/${missing}/contents/release/conda/linux-64/ghost-1.0-0.tar.bz2`,
				undefined,
				{ body: "x" },
			)
		).status,
	).toBe(404);
	expect(
		(await api("GET", `/repositories/${missing}/contents/release/conda`))
			.status,
	).toBe(404);
	expect(
		(
			await api(
				"DELETE",
				`/repositories/${missing}/contents/release/conda/linux-64/ghost-1.0-0.tar.bz2`,
			)
		).status,
	).toBe(404);

	const { artifactsRepositoryRid: rid } = await (
		await create(`hash-${crypto.randomUUID().slice(0, 8)}`)
	).json();
	const path = "noarch/hash-1.0-0.tar.bz2";
	const digest = async () =>
		await (await api("GET", "/repositories/recalledArtifactsHash")).json();
	await api(
		"PUT",
		`/repositories/${rid}/contents/release/conda/${path}`,
		undefined,
		{
			body: "x",
		},
	);
	const before = await digest();
	await api(
		"POST",
		`/repositories/${rid}/contents/release/recall/conda/recall`,
		{
			packages: [path],
			reason: "broken",
		},
	);
	const recalled = await digest();
	expect(recalled).not.toBe(before);
	await api(
		"POST",
		`/repositories/${rid}/contents/release/recall/conda/unrecall`,
		{ packages: [path] },
	);
	expect(await digest()).toBe(before);
	await api("DELETE", `/repositories/${rid}`);
});

test("artifacts publishing requires a current token for the same repository and layout", async () => {
	const { artifactsRepositoryRid: rid } = await (
		await create(`tok-${crypto.randomUUID().slice(0, 8)}`)
	).json();
	const { artifactsRepositoryRid: other } = await (
		await create(`tok-${crypto.randomUUID().slice(0, 8)}`)
	).json();
	const path = `/repositories/${rid}/contents/release/conda/noarch/tok-1.0-0.tar.bz2`;
	const put = (token?: string, target = path) =>
		rawApi("PUT", target, undefined, {
			body: "bytes",
			headers: token ? { "x-artifacts-token": token } : {},
		});
	const tokenFor = async (repo: string, layout: string) =>
		(await (await rawApi("GET", `/repositories/${repo}/${layout}/token`)).json())
			.token as string;

	expect((await put()).status).toBe(403);
	expect((await put("made-up")).status).toBe(403);
	expect((await put(await tokenFor(rid, "pypi"))).status).toBe(403);
	expect((await put(await tokenFor(other, "conda"))).status).toBe(403);
	const good = await tokenFor(rid, "CONDA");
	expect((await put(`${good.slice(0, -2)}xx`)).status).toBe(403);
	expect(
		(await rawApi("GET", `/repositories/${rid}/contents/release/conda/noarch/tok-1.0-0.tar.bz2`))
			.status,
	).toBe(404);
	expect((await put(good)).status).toBe(200);
	expect(
		(await rawApi("DELETE", path)).status,
	).toBe(403);
	expect(
		(
			await rawApi("DELETE", path, undefined, {
				headers: { "x-artifacts-token": good },
			})
		).status,
	).toBe(200);
	expect(
		tokenValid(await tokenFor(rid, "conda"), rid, "conda", "someone-else"),
	).toBe(false);
	expect(tokenValid(issueToken(rid, "conda", undefined, -1), rid, "conda")).toBe(
		false,
	);
	await rawApi("DELETE", `/repositories/${rid}`);
	await rawApi("DELETE", `/repositories/${other}`);
});

test("artifacts resolves package versions, pages and download stats through graphql", async () => {
	const { artifactsRepositoryRid: rid } = await (
		await create(`pkgs-${crypto.randomUUID().slice(0, 8)}`)
	).json();
	const contents = `/repositories/${rid}/contents/release`;
	for (const file of [
		"linux-64/tool-1.0-py_0.tar.bz2",
		"linux-64/tool-1.1-py_1.tar.bz2",
		"noarch/tool-1.2-py_2.conda",
		"noarch/other-9.0-py_0.tar.bz2",
	])
		await api("PUT", `${contents}/conda/${file}`, undefined, { body: "x" });
	await api("PUT", `${contents}/npm/@acme%2fwidgets`, {
		name: "@acme/widgets",
		versions: { "1.0.0": {}, "2.0.0": {} },
		"dist-tags": { latest: "2.0.0" },
		_attachments: {
			"widgets-1.0.0.tgz": { data: "eA==", content_type: "application/gzip" },
		},
	});
	await api(
		"PUT",
		`${contents}/maven/com/acme/util/2.1.0/util-2.1.0.jar`,
		undefined,
		{ body: "jar" },
	);

	const versions = `query V($rid: RID!, $name: String!, $pageToken: String) {
		artifactsRepository(repositoryRid: $rid) {
			_id
			packageByName(layout: CONDA, exactName: $name) {
				_id
				... on CondaPackage {
					artifactsV2(namespace: "RELEASE", pageSize: 2, pageToken: $pageToken) {
						values { repositoryRid name version platform buildString extension path _id }
						nextPageToken
					}
				}
			}
		}
	}`;
	type Page = {
		artifactsRepository: {
			packageByName: {
				__typename: string;
				artifactsV2: {
					values: {
						name: string;
						version: string;
						platform: string;
						buildString: string;
						extension: string;
						path: string;
					}[];
					nextPageToken: string | null;
				};
			};
		};
	};
	const first = resolveQuery(versions, { rid, name: "tool" }) as Page;
	expect(first.artifactsRepository.packageByName.__typename).toBe(
		"CondaPackage",
	);
	const page = first.artifactsRepository.packageByName.artifactsV2;
	expect(page.values).toHaveLength(2);
	expect(page.nextPageToken).toBe("2");
	const second = (
		resolveQuery(versions, { rid, name: "tool", pageToken: "2" }) as Page
	).artifactsRepository.packageByName.artifactsV2;
	expect(second.nextPageToken).toBeNull();
	const all = [...page.values, ...second.values];
	expect(all.map((item) => item.version).sort()).toEqual(["1.0", "1.1", "1.2"]);
	expect(all.every((item) => item.name === "tool")).toBe(true);
	expect(all.find((item) => item.version === "1.2")).toMatchObject({
		platform: "noarch",
		buildString: "py_2",
		extension: "CONDA",
	});
	expect(all.find((item) => item.version === "1.0")?.extension).toBe("TAR_BZ2");

	const missing = resolveQuery(versions, { rid, name: "nope" }) as Page;
	expect(missing.artifactsRepository.packageByName.artifactsV2.values).toEqual(
		[],
	);

	const path = "linux-64/tool-1.0-py_0.tar.bz2";
	await api("GET", `${contents}/conda/${path}`);
	await api("GET", `${contents}/conda/${path}`);
	const today = Math.floor(Date.now() / 864e5);
	const stats = resolveQuery(
		`query S($rid: RID!, $path: String!, $interval: DaysInterval!) {
			artifactsRepository(repositoryRid: $rid) {
				packageByName(layout: CONDA, exactName: "tool") {
					artifact(namespace: "RELEASE", path: $path) {
						_id
						... on CondaArtifact {
							downloadStats(daysInterval: $interval) {
								downloadCounts
								downloadsByConsumer {
									downloadCount
									consumer { rid }
								}
							}
						}
					}
				}
			}
		}`,
		{ rid, path, interval: { fromInclusive: today - 29, toInclusive: today } },
	) as {
		artifactsRepository: {
			packageByName: {
				artifact: { downloadStats: { downloadCounts: number[], downloadsByConsumer: { consumer: { rid: string }, downloadCount: number }[] } };
			};
		};
	};
	const counts =
		stats.artifactsRepository.packageByName.artifact.downloadStats
			.downloadCounts;
	expect(counts).toHaveLength(30);
	expect(counts.at(-1)).toBe(2);
	expect(counts.slice(0, -1).every((count) => count === 0)).toBe(true);
	
	const consumers = stats.artifactsRepository.packageByName.artifact.downloadStats.downloadsByConsumer;
	expect(consumers).toHaveLength(1);
	expect(consumers[0]?.downloadCount).toBe(2);
	expect(consumers[0]?.consumer?.rid).toBe("ri.multipass..user.78cdaabc-5f0d-49d8-a4c1-5251f635f027");

	const search = resolveQuery(
		`query P($rid: RID!, $pageSize: Int!, $pageToken: String) {
			artifactsRepository(repositoryRid: $rid) {
				npm: packageByName(layout: NPM, exactName: "@acme/widgets") {
					... on NpmPackage {
						artifactsV2(namespace: "RELEASE", pageSize: $pageSize, pageToken: $pageToken) {
							values { name version path size }
							nextPageToken
						}
					}
				}
				maven: packageByName(layout: MAVEN, exactName: "com.acme:util") {
					... on MavenPackage {
						artifactsV2(namespace: "RELEASE", pageSize: $pageSize, pageToken: $pageToken) {
							values { name group version }
						}
					}
				}
			}
		}`,
		{ rid, pageSize: 50 },
	) as {
		artifactsRepository: {
			npm: { artifactsV2: { values: { version: string }[] } };
			maven: { artifactsV2: { values: unknown[] } };
		};
	};
	expect(
		search.artifactsRepository.npm.artifactsV2.values
			.map((item) => item.version)
			.sort(),
	).toEqual(["1.0.0", "2.0.0"]);
	expect(search.artifactsRepository.maven.artifactsV2.values).toEqual([
		expect.objectContaining({
			name: "util",
			group: "com.acme",
			version: "2.1.0",
		}),
	]);
	await api("DELETE", `/repositories/${rid}`);
});

test("docker recall operations persist and expose current status", async () => {
	const { artifactsRepositoryRid: rid } = await (await create(`docker-${crypto.randomUUID().slice(0, 8)}`)).json();
	const path = "team/service/1.2.3.tar";
	const token = (await (await rawApi("GET", `/repositories/${rid}/docker/token`)).json()).token;
	expect((await rawApi("PUT", `/repositories/${rid}/contents/release/docker/${path}`, undefined, { body: "image", headers: { "x-artifacts-token": token } })).status).toBe(200);
	const artifact = { repositoryRid: rid, imageId: { name: "team/service", version: "1.2.3" } };
	const endpoint = (operation: string, payload: unknown) => rawApi("POST", `/docker/recalls/${operation}`, payload);
	expect(await (await endpoint("status", { artifact })).json()).toEqual({ recalled: false, recalledAt: null, reason: null });
	expect((await endpoint("recall", { artifact, reason: "vulnerable" })).status).toBe(204);
	const recalled = await (await endpoint("status", { artifact })).json();
	expect(recalled).toMatchObject({ recalled: true, reason: "vulnerable" });
	expect(typeof recalled.recalledAt).toBe("string");
	expect((await pg`select recalled_reason from artifacts_objects where repository_rid = ${rid} and layout = 'docker'`)[0].recalled_reason).toBe("vulnerable");
	expect((await endpoint("unrecall", { artifact })).status).toBe(204);
	expect((await (await endpoint("status", { artifact })).json()).recalled).toBe(false);
	await api("DELETE", `/repositories/${rid}`);
});

test("artifactsSearch search and getArtifactVersions return empty stubs", async () => {
	const resSearch = await artifactsSearch.handle({
		path: "/foundry-search/api/artifacts/v0/search",
		method: "POST",
		url: new URL("http://localhost/foundry-search/api/artifacts/v0/search"),
		req: new Request(
			"http://localhost/foundry-search/api/artifacts/v0/search",
			{ method: "POST" },
		),
		body: async () => ({}),
	});
	expect(resSearch?.status).toBe(200);

	const resVersions = await artifactsSearch.handle({
		path: "/foundry-search/api/artifacts/v0/artifact/versions",
		method: "POST",
		url: new URL(
			"http://localhost/foundry-search/api/artifacts/v0/artifact/versions",
		),
		req: new Request(
			"http://localhost/foundry-search/api/artifacts/v0/artifact/versions",
			{ method: "POST" },
		),
		body: async () => ({}),
	});
	expect(resVersions?.status).toBe(200);
});
