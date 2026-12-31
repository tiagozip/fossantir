import { beforeAll, describe, expect, test } from "bun:test";
import { kvGet, pg } from "../db";
import { claim, createOrganization, deleteOrganization, setOrganizationMembers, unclaim } from "../lib/access";
import { fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

beforeAll(async () => {
	await loadServices();
});

describe("EnvironmentService", () => {
	test("packages, profiles, and workbook environments are stateful", async () => {
		const call = async (
			method: string,
			path: string,
			body?: unknown,
			status = 200,
		) => {
			const url = new URL(`http://localhost${path}`);
			const response = await dispatch(
				new Request(url, {
					method,
					headers: { "content-type": "application/json" },
					body: body === undefined ? undefined : JSON.stringify(body),
				}),
				url,
				url.pathname,
			);
			if (!response) throw new Error(`unhandled ${method} ${path}`);
			expect(response.status).toBe(status);
			return status === 204 ? undefined : response.json();
		};

		const profile = await call("POST", "/vector/api/profiles", {
			name: "Python profile",
			language: "PYTHON",
			config: {
				condaEnvironmentDefinition: {
					bootstrapPackageMatchSpecs: ["python=3.11"],
				},
				defaultPins: { python: { version: "3.11" } },
				condaDockerEnabled: true,
			},
		});
		expect(await call("GET", "/vector/api/useProfileV2")).toBe(true);
		expect(
			(await call("GET", "/vector/api/getDefaultPins")).packageMatchSpecs.python
				.version,
		).toBe("3.11");
		const unpinnable = await call(
			"GET",
			"/vector/api/getUnpinnableCondaPackages",
		);
		expect(unpinnable.unpinnableCondaPackages).toContain("python");
		expect(
			(
				await call("POST", "/vector/api/unpinnableCondaPackages", {
					languages: ["SQL"],
				})
			).specs,
		).toEqual([]);
		const repositoryRid = `ri.artifacts.main.repository.${crypto.randomUUID()}`;
		await pg`insert into artifacts_repositories (rid, created_by) values (${repositoryRid}, 'test-user')`;
		await pg`insert into artifacts_objects (repository_rid, layout, path, content, content_type, size_bytes) values (${repositoryRid}, 'conda', 'linux-64/local-package-1.0-py_0.conda', ${Buffer.from("x")}, 'application/octet-stream', 1)`;
		expect(
			(
				await call("POST", "/vector/api/unpinnableCondaPackages", {
					languages: ["PYTHON"],
				})
			).unpinnableCondaPackages,
		).toContain("python");
		const uploaded = await call("POST", "/vector/api/packagesV2", {
			packageNames: ["local-package"],
		});
		expect(uploaded.packageInfos).toEqual([
			{
				packageName: "local-package",
				packageVersions: [
					{ packageVersion: "1.0", packageBuilds: [], isCustom: false },
				],
			},
		]);
		const ownerId = crypto.randomUUID();
		const ownerOrganization = createOrganization(`packages-${ownerId}`);
		setOrganizationMembers(ownerOrganization.rid, [ownerId]);
		claim(repositoryRid, "repository", { id: ownerId });
		const owned = await userContext.run(
			{ ...fallbackUser, id: ownerId, isAdmin: false },
			() =>
				call("POST", "/vector/api/packagesV2", {
					packageNames: ["local-package"],
				}),
		);
		expect(owned.packageInfos).toHaveLength(1);
		const hidden = await userContext.run(
			{ ...fallbackUser, id: crypto.randomUUID(), isAdmin: false },
			() =>
				call("POST", "/vector/api/packagesV2", {
					packageNames: ["local-package", "pandas"],
				}),
		);
		expect(
			hidden.packageInfos.map(
				(item: { packageName: string }) => item.packageName,
			),
		).toEqual(["pandas"]);
		unclaim(repositoryRid);
		deleteOrganization(ownerOrganization.rid);
		const allPackages = await call("GET", "/vector/api/packages");
		expect(
			allPackages.packageInfos.some(
				(item: { packageName: string }) => item.packageName === "local-package",
			),
		).toBe(true);
		const filtered = await call("POST", "/vector/api/packagesV2", {
			packageNames: ["pandas"],
		});
		expect(
			filtered.packageInfos.map(
				(item: { packageName: string }) => item.packageName,
			),
		).toEqual(["pandas"]);

		const created = await call("POST", "/vector/api/workbooks", {
			name: "environment workbook",
			parentFolderRid: "ri.compass.main.folder.0",
		});
		const rid = encodeURIComponent(created.workbook.rid);
		const available = await call(
			"GET",
			`/vector/api/workbooks/${rid}/availableVectorEnvironments`,
		);
		expect(available.profilesAndEnvironments["Python profile"]).toBeDefined();
		const availableV2 = await call(
			"GET",
			`/vector/api/workbooks/${rid}/availableVectorEnvironmentsV2`,
		);
		expect(
			availableV2.profilesAndEnvironments["Python profile"]
				.vectorEnvironmentByProfileSubtype.DEFAULT.condaEnvironmentDefinition
				.bootstrapPackageMatchSpecs,
		).toEqual(["python=3.11"]);
		expect(
			(
				await call(
					"GET",
					`/vector/api/workbooks/${rid}/defaultVectorEnvironment`,
				)
			).vectorEnvironmentByProfileSubtype.DEFAULT,
		).toBeDefined();
		expect(
			await call(
				"POST",
				`/vector/api/workbooks/${rid}/profilesIneligibleForCondaDocker`,
				{ profiles: [profile.rid, "missing"] },
			),
		).toEqual(["missing"]);

		await call(
			"POST",
			`/vector/api/workbooks/${rid}/branches/master/profile`,
			{ profileRid: profile.rid, profileSubType: "DEFAULT" },
			204,
		);
		const selected = await call(
			"GET",
			`/vector/api/workbooks/${rid}/branches/master/environment`,
		);
		expect(
			selected.condaEnvironmentDefinition.bootstrapPackageMatchSpecs,
		).toEqual(["python=3.11"]);
		expect(
			await call(
				"GET",
				`/vector/api/workbooks/${rid}/branches/master/environmentv2`,
			),
		).toEqual(selected);
		expect(
			(
				await call(
					"GET",
					`/vector/api/workbooks/${rid}/branches/master/resolvedEnvironment`,
				)
			).resolvedCondaEnvironment.packages,
		).toContainEqual({ name: "python", version: "3.11" });
		expect(
			await call(
				"GET",
				`/vector/api/workbooks/${rid}/branches/master/artifactsBackingRepoStatuses`,
			),
		).toEqual({ statuses: {} });
		await call(
			"POST",
			`/vector/api/workbooks/${rid}/branches/master/sparkProfile`,
			{ profile: "interactive" },
			204,
		);
		const stored = await kvGet<{
			branches: [string, { settings: Record<string, unknown> }][];
		}>("vector-workbook", created.workbook.rid);
		expect(stored?.branches[0][1].settings.sparkProfile).toEqual({
			profile: "interactive",
		});
		await call(
			"POST",
			`/vector/api/workbooks/${rid}/branches/master/resetSparkProfile`,
			undefined,
			204,
		);
		const reset = await kvGet<{
			branches: [string, { settings: Record<string, unknown> }][];
		}>("vector-workbook", created.workbook.rid);
		expect(reset?.branches[0][1].settings.sparkProfile).toBeUndefined();
		await call(
			"POST",
			`/vector/api/workbooks/${rid}/branches/master/environment`,
			{
				backingRepositoryRids: [],
				bootstrapCondaDependencies: [],
				condaDependencies: ["pandas=2.2.3"],
			},
			204,
		);
		expect(
			(
				await call(
					"GET",
					`/vector/api/workbooks/${rid}/branches/master/environment`,
				)
			).condaEnvironmentDefinition.packageMatchSpecs,
		).toEqual(["pandas=2.2.3"]);
		await call(
			"POST",
			`/vector/api/workbooks/${rid}/branches/master/vectorEnvironment`,
			{
				backingRepositoryRids: [
					repositoryRid,
					"ri.artifacts.main.repository.missing",
				],
				bootstrapCondaDependencies: [],
				condaDependencies: ["numpy=2.1.2"],
			},
			204,
		);
		expect(
			(
				await call(
					"GET",
					`/vector/api/workbooks/${rid}/branches/master/environment`,
				)
			).condaEnvironmentDefinition.packageMatchSpecs,
		).toEqual(["numpy=2.1.2"]);
		expect(
			(
				await call(
					"GET",
					`/vector/api/workbooks/${rid}/branches/master/environmentv2`,
				)
			).condaEnvironmentDefinition.packageMatchSpecs,
		).toEqual(["numpy=2.1.2"]);
		expect(
			(
				await call(
					"GET",
					`/vector/api/workbooks/${rid}/branches/master/artifactsBackingRepoStatuses`,
				)
			).statuses,
		).toEqual({
			[repositoryRid]: "AVAILABLE",
			"ri.artifacts.main.repository.missing": "MISSING",
		});
		expect(
			(
				await call(
					"POST",
					`/vector/api/workbooks/${rid}/branches/master/pinResolvedEnvironment`,
				)
			).resolvedCondaEnvironment.packages[0],
		).toEqual({ name: "numpy", version: "2.1.2" });
		const pinned = await kvGet<{
			branches: [string, { settings: Record<string, unknown> }][];
		}>("vector-workbook", created.workbook.rid);
		expect(pinned?.branches[0][1].settings.pinnedEnvironment).toEqual({
			packages: [{ name: "numpy", version: "2.1.2" }],
		});
		await call(
			"POST",
			`/vector/api/workbooks/${rid}/branches/master/resetEnvironment`,
			undefined,
			204,
		);
		expect(
			(
				await call(
					"GET",
					`/vector/api/workbooks/${rid}/branches/master/environment`,
				)
			).condaEnvironmentDefinition.packageMatchSpecs,
		).toEqual([]);
		expect(
			(
				await call(
					"GET",
					`/vector/api/workbooks/${rid}/branches/master/environmentv2`,
				)
			).condaEnvironmentDefinition.packageMatchSpecs,
		).toEqual([]);
		const resetEnvironment = await kvGet<{
			branches: [string, { settings: Record<string, unknown> }][];
		}>("vector-workbook", created.workbook.rid);
		expect(
			resetEnvironment?.branches[0][1].settings.pinnedEnvironment,
		).toBeUndefined();
		await pg`delete from artifacts_objects where repository_rid = ${repositoryRid}`;
		await pg`delete from artifacts_repositories where rid = ${repositoryRid}`;
		await call(
			"DELETE",
			`/vector/api/profiles/${encodeURIComponent(profile.rid)}`,
			undefined,
			204,
		);
		expect(await call("GET", "/vector/api/useProfileV2")).toBe(false);
	}, 30_000);
});
