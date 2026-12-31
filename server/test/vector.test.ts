import { describe, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

describe("vector", () => {
	test(
		"branch creation copies source branch nodes",
		async () => {
		const server = await startServer("fossantir_vector_branch_copy", {
			FOSSANTIR_ADMIN_USERNAME: "admin",
			FOSSANTIR_ADMIN_PASSWORD: "password123",
		});
		try {
			const session = await login(server.origin, "admin", "password123");
			expect(session.response.status).toBe(200);
			const { cookie } = session;

			const create = await fetch(`${server.origin}/vector/api/workbooks`, {
				method: "POST",
				headers: { "content-type": "application/json", cookie },
				body: JSON.stringify({
					name: "w",
					parentFolderRid: "ri.compass.main.folder.0",
				}),
			});
			expect(create.status).toBe(200);
			const created = await create.json();
			const rid = created.workbook.rid;

			const node = await fetch(
				`${server.origin}/vector/api/workbooks/${encodeURIComponent(rid)}/branches/master/logicNodes`,
				{
					method: "POST",
					headers: { "content-type": "application/json", cookie },
					body: JSON.stringify({
						spec: { type: "python", version: 1 },
						inputs: [],
						outputAlias: "out",
						displayOptions: { position: { x: 1, y: 2 } },
					}),
				},
			);
			expect(node.status).toBe(200);
			const nodeBody = await node.json();
			const nodeId = nodeBody.logicNode.id;

			const branch = await fetch(
				`${server.origin}/vector/api/workbooks/${encodeURIComponent(rid)}/branches`,
				{
					method: "POST",
					headers: { "content-type": "application/json", cookie },
					body: JSON.stringify({ name: "b1", fromBranchName: "master" }),
				},
			);
			expect(branch.status).toBe(200);

			const list = await fetch(
				`${server.origin}/vector/api/workbooks/${encodeURIComponent(rid)}/branches/b1/logicNodes-batchGet`,
				{
					method: "POST",
					headers: { "content-type": "application/json", cookie },
					body: JSON.stringify({}),
				},
			);
			expect(list.status).toBe(200);
			const listed = await list.json();
			expect(listed.logicNodes).toHaveLength(1);
			expect(listed.logicNodes[0].id).toBe(nodeId);
		} finally {
			await server.stop();
		}
		},
		{ timeout: 180_000 },
	);

	test(
		"environment and data node routes return client-compatible shapes",
		async () => {
			const server = await startServer("fossantir_vector_environment_shapes", {
				FOSSANTIR_ADMIN_USERNAME: "admin",
				FOSSANTIR_ADMIN_PASSWORD: "password123",
			});
			try {
				const session = await login(server.origin, "admin", "password123");
				expect(session.response.status).toBe(200);
				const { cookie } = session;

				const packages = await fetch(`${server.origin}/vector/api/packages`, {
					headers: { cookie },
				});
				expect(packages.status).toBe(200);
				expect(await packages.json()).toEqual({
					packageInfos: [
						{
							packageName: "python",
							packageVersions: [
								{ packageVersion: "3.11", packageBuilds: [], isCustom: false },
								{ packageVersion: "", packageBuilds: [] },
								{ packageVersion: "custom", packageBuilds: [], isCustom: true },
							],
						},
						{
							packageName: "pandas",
							packageVersions: [
								{ packageVersion: "2.2.3", packageBuilds: [], isCustom: false },
								{ packageVersion: "", packageBuilds: [] },
								{ packageVersion: "custom", packageBuilds: [], isCustom: true },
							],
						},
						{
							packageName: "numpy",
							packageVersions: [
								{ packageVersion: "2.1.2", packageBuilds: [], isCustom: false },
								{ packageVersion: "", packageBuilds: [] },
								{ packageVersion: "custom", packageBuilds: [], isCustom: true },
							],
						},
					],
				});

				const unpinnable = await fetch(
					`${server.origin}/vector/api/getUnpinnableCondaPackages`,
					{ headers: { cookie } },
				);
				expect(unpinnable.status).toBe(200);
				expect(await unpinnable.json()).toEqual({
					specs: [],
					unpinnableCondaPackages: [],
				});

				const pins = await fetch(`${server.origin}/vector/api/getDefaultPins`, {
					headers: { cookie },
				});
				expect(pins.status).toBe(200);
				expect(await pins.json()).toEqual({ packageMatchSpecs: {} });

				const repos = await fetch(
					`${server.origin}/vector/api/required-backing-repos`,
					{ headers: { cookie } },
				);
				expect(repos.status).toBe(200);
				expect(await repos.json()).toEqual({ repositories: [] });

				const create = await fetch(`${server.origin}/vector/api/workbooks`, {
					method: "POST",
					headers: { "content-type": "application/json", cookie },
					body: JSON.stringify({
						name: "w",
						parentFolderRid: "ri.compass.main.folder.0",
					}),
				});
				expect(create.status).toBe(200);
				const created = await create.json();
				const rid = created.workbook.rid;

				const node = await fetch(
					`${server.origin}/vector/api/workbooks/${encodeURIComponent(rid)}/branches/master/logicNodes`,
					{
						method: "POST",
						headers: { "content-type": "application/json", cookie },
						body: JSON.stringify({
							spec: { type: "python", version: 1 },
							inputs: [],
							outputAlias: "out",
							displayOptions: { position: { x: 1, y: 2 } },
						}),
					},
				);
				expect(node.status).toBe(200);
				const nodeBody = await node.json();
				expect(nodeBody.dataNode).toMatchObject({
					id: `${nodeBody.logicNode.id}-data`,
					alias: "out",
					info: {
						datasetRid: "",
						shouldCache: false,
						shouldPreview: false,
						shouldRowCount: false,
						shouldSever: false,
						shouldPersist: "USE_WORKBOOK_OUTPUT_FOLDER",
					},
				});

				const dataNodes = await fetch(
					`${server.origin}/vector/api/workbooks/${encodeURIComponent(rid)}/branches/master/dataNodes-batchGet`,
					{
						method: "POST",
						headers: { "content-type": "application/json", cookie },
						body: JSON.stringify({}),
					},
				);
				expect(dataNodes.status).toBe(200);
				expect(await dataNodes.json()).toMatchObject({
					dataNodes: [nodeBody.dataNode],
				});

				const updatePersist = await fetch(
					`${server.origin}/vector/api/workbooks/${encodeURIComponent(rid)}/branches/master/dataNodes/${encodeURIComponent(nodeBody.dataNode.id)}/shouldPersist`,
					{
						method: "POST",
						headers: { "content-type": "application/json", cookie },
						body: JSON.stringify({ shouldPersist: "NEVER" }),
					},
				);
				expect(updatePersist.status).toBe(204);

				const updatePreview = await fetch(
					`${server.origin}/vector/api/workbooks/${encodeURIComponent(rid)}/branches/master/dataNodes/${encodeURIComponent(nodeBody.dataNode.id)}/shouldPreview`,
					{
						method: "POST",
						headers: { "content-type": "application/json", cookie },
						body: JSON.stringify({ shouldPreview: true }),
					},
				);
				expect(updatePreview.status).toBe(204);

				const filteredDataNodes = await fetch(
					`${server.origin}/vector/api/workbooks/${encodeURIComponent(rid)}/branches/master/dataNodes-batchGet`,
					{
						method: "POST",
						headers: { "content-type": "application/json", cookie },
						body: JSON.stringify({ nodeIds: [nodeBody.dataNode.id] }),
					},
				);
				expect(filteredDataNodes.status).toBe(200);
				expect(await filteredDataNodes.json()).toMatchObject({
					dataNodes: [
						{
							...nodeBody.dataNode,
							info: {
								...nodeBody.dataNode.info,
								shouldPersist: "NEVER",
								shouldPreview: true,
								derivedVectorDataset: { ...nodeBody.dataNode.info.derivedVectorDataset, shouldPersist: "NEVER", shouldPreview: true },
							},
						},
					],
				});
			} finally {
				await server.stop();
			}
		},
		{ timeout: 180_000 },
	);
	test(
		"workbook editor bootstrap shapes",
		async () => {
			const server = await startServer("fossantir_vector_editor", {
				FOSSANTIR_ADMIN_USERNAME: "admin",
				FOSSANTIR_ADMIN_PASSWORD: "password123",
			});
			try {
				const { cookie } = await login(server.origin, "admin", "password123");
				const call = async (method: string, path: string, body?: unknown) => {
					const response = await fetch(`${server.origin}/vector/api${path}`, {
						method,
						headers: { "content-type": "application/json", cookie },
						body: body === undefined ? undefined : JSON.stringify(body),
					});
					expect(response.status).toBe(200);
					return response.json();
				};
				const created = await call("POST", "/workbooks", {
					name: "editor",
					parentFolderRid: "ri.compass.main.folder.0",
				});
				const rid = encodeURIComponent(created.workbook.rid);
				expect(created.workbook.repositoryRid).toStartWith("ri.stemma.main.repository.");
				expect(await call("GET", `/workbooks/${rid}/merges?status=OPEN`)).toEqual({ merges: [] });
				expect(await call("GET", "/templates")).toEqual([]);
				expect(await call("GET", "/templates-getRecent")).toEqual([]);
				expect(await call("POST", "/templates-batchGetVersions", { templateVersions: {} })).toEqual({ templates: {} });
				const branch = await call("GET", `/workbooks/${rid}/branches/master`);
				expect(branch.decoratedBranchDetail.detail).toMatchObject({
					type: "WORKBOOK",
					openLocation: { left: 0, top: 0, scale: 1 },
					environmentSettings: {},
				});
				const branches = await call("GET", `/workbooks/${rid}/branches`);
				expect(branches.decoratedBranchDetails).toHaveLength(1);
				expect(await call("GET", `/workbooks/${rid}/branches/master/lock`)).toEqual({ lockStatus: "UNLOCKED" });
				expect(await call("POST", `/workbooks/${rid}/branches/master/logicNodes-batchGet`, {})).toMatchObject({ nodes: [] });
				expect(await call("POST", `/workbooks/${rid}/branches/master/paths-batchGet`, {})).toEqual({ paths: [] });
				expect(await call("POST", `/workbooks/${rid}/branches/master/templateGroup-batchGet`, {})).toEqual({ templateGroups: [] });
				expect(await call("POST", `/workbooks/${rid}/branches/master/get-running`, {})).toEqual({ nodeBuilds: {} });
				expect(await call("GET", `/workbooks/${rid}/projectScopeMigrationStatus`)).toEqual({ status: "SHOULD_NOT_MIGRATE" });
				expect(await call("GET", `/sessions/workbooks/${rid}/branches/master/getPinnedSession`)).toEqual({});
				const env = await call("GET", `/workbooks/${rid}/branches/master/environmentv2`);
				expect(env.condaEnvironmentDefinition.packageMatchSpecs).toEqual([]);
				const ping = await call("POST", `/workbooks/${rid}/branches/master/pingSession`, {});
				expect(ping.statusDetailByLanguage).toEqual({});
			} finally {
				await server.stop();
			}
		},
		{ timeout: 180_000 },
	);
	test(
		"batch node edits, display options and environment settings",
		async () => {
			const server = await startServer("fossantir_r10_vector_1_batch", {
				FOSSANTIR_ADMIN_USERNAME: "admin",
				FOSSANTIR_ADMIN_PASSWORD: "password123",
			});
			try {
				const { cookie } = await login(server.origin, "admin", "password123");
				const call = async (method: string, path: string, body?: unknown, status = 200) => {
					const response = await fetch(`${server.origin}/vector/api${path}`, {
						method,
						headers: { "content-type": "application/json", cookie },
						body: body === undefined ? undefined : JSON.stringify(body),
					});
					expect(response.status).toBe(status);
					return status === 204 ? undefined : response.json();
				};
				const created = await call("POST", "/workbooks", {
					name: "batch",
					parentFolderRid: "ri.compass.main.folder.0",
				});
				const rid = encodeURIComponent(created.workbook.rid);
				const base = `/workbooks/${rid}/branches/master`;
				const spec = { type: "code", code: { code: "def f(): pass", inputSpecs: {} } };
				const batch = await call("POST", `${base}/logicNodes-batchCreate`, {
					requests: [
						{ spec, inputs: [], outputAlias: "a", displayOptions: { position: { x: 0, y: 0 } } },
						{ spec, inputs: [], outputAlias: "b" },
					],
				});
				expect(batch.responses).toHaveLength(2);
				const [a, b] = batch.responses.map((r: { logicNode: { id: string } }) => r.logicNode.id);
				expect(batch.responses[0].dataNode.id).toBe(`${a}-data`);
				expect(await call("GET", `${base}/logicNodes/${a}/getCode`)).toEqual({ code: "def f(): pass" });
				const updated = await call("POST", `${base}/logicNodes-batchUpdate`, {
					requests: { [a]: { spec, inputs: [], outputAlias: "renamed" } },
				});
				expect(updated.logicNodes[a].outputAlias).toBe("renamed");
				const data = await call("POST", `${base}/dataNodes-batchGet`, { nodeIds: [`${a}-data`] });
				expect(data.nodes[0].alias).toBe("renamed");
				await call("POST", `${base}/displayNodes/${a}/displayOptions`, { position: { x: 5, y: 6 } });
				await call("POST", `${base}/displayNodes-batchUpdateDisplayOptions`, {
					requests: { [b]: { position: { x: 7, y: 8 } } },
				}, 204);
				const displays = await call("POST", `${base}/displayNodes-batchGet`, {});
				const positions = Object.fromEntries(
					displays.displayNodes.map((d: { id: string; options: { position: unknown } }) => [d.id, d.options.position]),
				);
				expect(positions).toEqual({ [a]: { x: 5, y: 6 }, [b]: { x: 7, y: 8 } });
				await call("POST", `${base}/dataNodes-batchSetShouldPersist`, { nodeIds: [`${b}-data`], shouldPersist: "ALWAYS" }, 204);
				const persisted = await call("POST", `${base}/dataNodes-batchGet`, { nodeIds: [`${b}-data`] });
				expect(persisted.nodes[0].info.shouldPersist).toBe("ALWAYS");
				await call("POST", `${base}/logicNodes-batchDelete`, { nodeIds: [a] }, 204);
				const left = await call("POST", `${base}/logicNodes-batchGet`, {});
				expect(left.nodes.map((n: { id: string }) => n.id)).toEqual([b]);
				await call("POST", `${base}/sparkProfile`, { profile: "interactive" }, 204);
				await call("POST", `${base}/resetSparkProfile`, undefined, 204);
				expect(await call("GET", `${base}/resolvedEnvironment`)).toEqual({ resolvedCondaEnvironment: null });
				expect(await call("GET", `/workbooks/${rid}/availableVectorEnvironmentsV2`)).toEqual({ profilesAndEnvironments: {} });
				expect(await call("GET", `/workbooks/${rid}/canEnableOptionalPersistence`)).toBe(false);
				await call("POST", `${base}/logicNodes-batchCreate`, { requests: [{ inputs: [] }] }, 400);
			} finally {
				await server.stop();
			}
		},
		{ timeout: 180_000 },
	);
});
