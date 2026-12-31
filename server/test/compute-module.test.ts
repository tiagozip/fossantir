import { expect, test } from "bun:test";
import { byRid } from "../lib/store";
import deployedApps from "../services/deployed-apps";
import gateway from "../services/graphql-gateway";

const prefix = "/contour-backend-multiplexer/api";
const projectRid = "ri.compass.main.folder.proj-demo";

const rest = async (method: string, suffix: string, value: unknown = {}) => {
	const url = new URL(`http://localhost${prefix}${suffix}`);
	const response = await deployedApps.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => value,
	});
	if (!response) throw new Error(`unhandled ${method} ${suffix}`);
	return response;
};

const gql = async (name: string, query: string, variables: unknown) => {
	const url = new URL("http://localhost/graphql-gateway/api/bulk");
	const response = await gateway.handle({
		url,
		path: url.pathname,
		method: "POST",
		req: new Request(url, { method: "POST" }),
		body: async () => ({
			operations: { [name]: query },
			requests: [{ hash: name, name, variables }],
		}),
	});
	if (!response) throw new Error("gateway did not handle the batch");
	const text = await response.text();
	return JSON.parse(text.trim().slice(5)).data;
};

const create = async (name: string, parent = projectRid) =>
	rest("POST", "/deployed-apps", {
		parentFolderRid: parent,
		displayName: name,
		telemetrySessionTags: [],
	});

const statusQuery = `query Status($rid: RID!) {
  resourceMetadata(rid: $rid) {
    name
    projectRid
    type { name service }
    resource {
      __typename
      ... on DeployedApplication {
        jobSpec { rid }
        availableAuthModes
        computationParameters {
          ... on DeployedApplicationComputationParamsV1 {
            authMode
            inputs { alias inputV3 { ... on CatalogBranch { name resource { rid } } } }
            foundryContainerizedApplication {
              containers {
                name
                image {
                  name
                  tagOrDigest { ... on ContainerizedApplicationContainerImageTagOrDigest_Tag { value } }
                  imagePullMetadata {
                    ... on ContainerizedApplicationContainerImagePullMetadata_FoundryArtifacts {
                      artifactsRepositoryRid
                      artifactsRepositoryV2 { ... on LocalArtifactsRepository { resourceMetadata { rid name } permissions { canManage canImport } } }
                    }
                  }
                }
              }
            }
          }
        }
        runtimeParameters {
          ... on DeployedApplicationRuntimeParamsV1 { scalingConfig { minReplicas maxReplicas concurrencyLimit } }
        }
        defaultBranch { status { jobReport { rid status } currentReplicaSet { state totalReplicas responsiveReplicas } targetReplicaSet { state } } }
      }
    }
  }
}`;

test("a compute module rid parses as a foundry deployed-app so the file list can label it", async () => {
	const { deployedAppRid } = await (await create("cm rid shape")).json();
	expect(deployedAppRid).toMatch(/^ri\.foundry\.main\.deployed-app\.[0-9a-f-]{36}$/);
	const data = await gql(
		"Label",
		"query Label($rid: RID!) { resourceMetadata(rid: $rid) { rid type { name service } } }",
		{ rid: deployedAppRid },
	);
	expect(data.resourceMetadata.type.name).toBe("Compute module");
});

test("create places the compute module in a project and rejects bad parents", async () => {
	const created = await create("cm create");
	expect(created.status).toBe(200);
	const { deployedAppRid } = await created.json();
	const resource = byRid(deployedAppRid);
	expect(resource?.type).toBe("deployed-app");
	expect(resource?.parent).toBe(projectRid);

	const duplicate = await create("cm create");
	expect(duplicate.status).toBe(409);
	expect((await duplicate.json()).errorName).toBe(
		"Compass:DuplicateName",
	);

	const outsideProject = await create("cm home", "ri.compass.main.folder.home");
	expect(outsideProject.status).toBe(400);
	expect((await outsideProject.json()).errorName).toBe(
		"Default:InvalidArgument",
	);

	expect(
		(await create("cm missing", "ri.compass.main.folder.nope")).status,
	).toBe(404);
	expect(
		(await rest("POST", "/deployed-apps", { parentFolderRid: projectRid }))
			.status,
	).toBe(400);
});

test("graphql serves the compute module with configuration and start state", async () => {
	const { deployedAppRid: rid } = await (await create("cm graphql")).json();
	const fresh = (await gql("Status", statusQuery, { rid })).resourceMetadata;
	expect(fresh.projectRid).toBe(projectRid);
	expect(fresh.type).toMatchObject({
		name: "Compute module",
		service: "deployed-apps",
	});
	expect(fresh.resource.__typename).toBe("DeployedApplication");
	expect(fresh.resource.jobSpec).toBeNull();
	expect(fresh.resource.availableAuthModes).toContain("SECURE_BUILD");
	expect(fresh.resource.defaultBranch.status).toBeNull();

	const configured = (
		await gql(
			"UpdateConfig",
			`mutation UpdateConfig($rid: RID!, $containers: [ContainerizedApplicationContainerInput!], $authMode: DeployedApplicationAuthMode, $inputs: [DeployedApplicationComputationInputWithAliasInput!], $scalingConfig: DeployedApplicationScalingConfigInput) {
  updateDeployedApplicationConfiguration(rid: $rid, containers: $containers, authMode: $authMode, inputsV2: $inputs, scalingConfig: $scalingConfig) {
    computationParameters { ... on DeployedApplicationComputationParamsV1 { authMode inputs { alias } foundryContainerizedApplication { containers { name } } } }
  }
}`,
			{
				rid,
				authMode: "SECURE_BUILD",
				containers: [
					{
						name: "main",
						image: {
							imagePullMetadata: { artifactsRepositoryRid: "ri.missing" },
							name: "worker",
							tagOrVersion: { tag: "1.2.3" },
						},
					},
				],
				inputs: [
					{
						alias: "orders",
						input: {
							catalogBranch: {
								rid: "ri.foundry.main.dataset.orders",
								branchName: "master",
							},
						},
					},
				],
				scalingConfig: { minReplicas: 2, maxReplicas: 4, concurrencyLimit: 3 },
			},
		)
	).updateDeployedApplicationConfiguration;
	expect(configured.computationParameters.authMode).toBe("SECURE_BUILD");
	expect(configured.computationParameters.inputs).toEqual([
		{
			__typename: "DeployedApplicationComputationInputWithAlias",
			alias: "orders",
		},
	]);

	const loaded = (await gql("Status", statusQuery, { rid })).resourceMetadata
		.resource;
	expect(loaded.jobSpec.rid).toContain("ri.foundry.main.jobspec.");
	const container =
		loaded.computationParameters.foundryContainerizedApplication.containers[0];
	expect(container.name).toBe("main");
	expect(container.image.name).toBe("worker");
	expect(container.image.tagOrDigest.value).toBe("1.2.3");
	expect(container.image.imagePullMetadata).toMatchObject({
		artifactsRepositoryRid: "ri.missing",
		artifactsRepositoryV2: {
			__typename: "LocalArtifactsRepository",
			resourceMetadata: { rid: "ri.missing", name: "ri.missing" },
			permissions: { canManage: false, canImport: false },
		},
	});
	expect(loaded.computationParameters.inputs[0].inputV3).toMatchObject({
		name: "master",
		resource: { rid: "ri.foundry.main.dataset.orders" },
	});
	expect(loaded.runtimeParameters.scalingConfig).toMatchObject({
		minReplicas: 2,
		maxReplicas: 4,
		concurrencyLimit: 3,
	});

	await rest("POST", `/deployed-apps/${rid}/start`);
	const running = (await gql("Status", statusQuery, { rid })).resourceMetadata
		.resource.defaultBranch.status;
	expect(running.jobReport.status).toBe("RUNNING");
	expect(running.currentReplicaSet).toMatchObject({
		state: "ACTIVE",
		totalReplicas: 2,
		responsiveReplicas: 0,
	});
	expect(running.targetReplicaSet).toBeNull();

	await rest("POST", `/deployed-apps/${rid}/stop`);
	const stopped = (await gql("Status", statusQuery, { rid })).resourceMetadata
		.resource.defaultBranch.status;
	expect(stopped).toBeNull();
});

test("history records config updates, starts and stops newest first", async () => {
	const { deployedAppRid: rid } = await (await create("cm history")).json();
	await rest("POST", `/deployed-apps/${rid}/start`);
	await rest("POST", `/deployed-apps/${rid}/stop`);
	const query = `query History($rid: RID!, $pageSize: Int!, $pageToken: Long) {
  resourceMetadata(rid: $rid) {
    resource {
      ... on DeployedApplication {
        history(pageSize: $pageSize, pageToken: $pageToken) {
          history { event { __typename } timestamp }
          nextPageToken
        }
      }
    }
  }
}`;
	const first = (await gql("History", query, { rid, pageSize: 2 }))
		.resourceMetadata.resource.history;
	expect(
		first.history.map(
			(entry: { event: { __typename: string } }) => entry.event.__typename,
		),
	).toEqual([
		"DeployedApplicationRunStopEvent",
		"DeployedApplicationRunStartEvent",
	]);
	expect(first.nextPageToken).toBe(2);
	const second = (
		await gql("History", query, {
			rid,
			pageSize: 2,
			pageToken: first.nextPageToken,
		})
	).resourceMetadata.resource.history;
	expect(
		second.history.map(
			(entry: { event: { __typename: string } }) => entry.event.__typename,
		),
	).toEqual(["DeployedApplicationConfigUpdateEvent"]);
	expect(second.nextPageToken).toBeNull();

	const running = await (
		await rest("POST", "/deployed-apps/running-paginated", { pageSize: 50 })
	).json();
	expect(
		running.deployedApps.some(
			(app: { deployedAppRid: string }) => app.deployedAppRid === rid,
		),
	).toBe(false);
});

test("rest reads and updates configuration and lists running modules", async () => {
	const { deployedAppRid: rid } = await (await create("cm rest")).json();
	expect(
		(
			await rest("PUT", `/deployed-apps/${rid}`, {
				computationParameters: {
					computationParamsV1: { authMode: "OUTBOUND" },
				},
				runtimeParameters: {
					runtimeParamsV1: {
						scalingConfig: { minReplicas: 1, maxReplicas: 3 },
						foundryServiceAccess: ["CATALOG"],
					},
				},
			})
		).status,
	).toBe(204);
	const read = await (await rest("GET", `/deployed-apps/${rid}/v2`)).json();
	expect(read.computationParameters.computationParamsV1.authMode).toBe(
		"OUTBOUND",
	);
	expect(read.runtimeParameters.runtimeParamsV1.scalingConfig.maxReplicas).toBe(
		3,
	);
	expect(read.runtimeParameters.runtimeParamsV1.foundryServiceAccess).toEqual([
		"CATALOG",
	]);

	await rest("POST", `/deployed-apps/${rid}/start`);
	const status = await (
		await rest("GET", `/deployed-apps/${rid}/master/status`)
	).json();
	expect(status.currentReplicaSet.state).toBe("ACTIVE");
	expect(status.targetReplicaSet).toBeNull();
	const running = await (
		await rest("POST", "/deployed-apps/running-paginated", { pageSize: 50 })
	).json();
	expect(
		running.deployedApps.map(
			(app: { deployedAppRid: string }) => app.deployedAppRid,
		),
	).toContain(rid);
	await rest("POST", `/deployed-apps/${rid}/stop`);
	const stopped = await (
		await rest("GET", `/deployed-apps/${rid}/master/status`)
	).json();
	expect(stopped.currentReplicaSet.state).toBeUndefined();

	expect(
		(await rest("GET", "/deployed-apps/ri.deployed-apps.main.app.nope/v2"))
			.status,
	).toBe(404);
	expect(
		(await rest("POST", "/deployed-apps/ri.deployed-apps.main.app.nope/start"))
			.status,
	).toBe(404);
});

test("rename and source imports go through graphql", async () => {
	const { deployedAppRid: rid } = await (await create("cm rename")).json();
	const renamed = (
		await gql(
			"Rename",
			"mutation Rename($rid: RID!, $name: String!) { renameResource(rid: $rid, name: $name) { error resource { name } } }",
			{ rid, name: "cm renamed" },
		)
	).renameResource;
	expect(renamed.error).toBeNull();
	expect(renamed.resource.name).toBe("cm renamed");
	expect(byRid(rid)?.name).toBe("cm renamed");

	const clash = (
		await gql(
			"Rename",
			"mutation Rename($rid: RID!, $name: String!) { renameResource(rid: $rid, name: $name) { error resource { name } } }",
			{ rid, name: "cm graphql" },
		)
	).renameResource;
	expect(clash.resource).toBeNull();

	const imports = (
		await gql(
			"Import",
			"mutation Import($rid: RID!, $add: [RID!]!, $remove: [RID!]!) { modifyDeployedApplicationMagritteSourceImports(deployedApplicationRid: $rid, magritteSourcesToImport: $add, magritteSourcesToRemoveImportOf: $remove) { rid externalSources { imported externalSourceRid } } }",
			{ rid, add: ["ri.magritte.main.source.a"], remove: [] },
		)
	).modifyDeployedApplicationMagritteSourceImports;
	expect(imports.rid).toBe(rid);
	expect(imports.externalSources).toEqual([
		{
			__typename: "DeployedApplicationExternalSource",
			imported: true,
			externalSourceRid: "ri.magritte.main.source.a",
		},
	]);
	const removed = (
		await gql(
			"Import",
			"mutation Import($rid: RID!, $add: [RID!]!, $remove: [RID!]!) { modifyDeployedApplicationMagritteSourceImports(deployedApplicationRid: $rid, magritteSourcesToImport: $add, magritteSourcesToRemoveImportOf: $remove) { rid externalSources { imported externalSourceRid } } }",
			{ rid, add: [], remove: ["ri.magritte.main.source.a"] },
		)
	).modifyDeployedApplicationMagritteSourceImports;
	expect(removed.externalSources[0].imported).toBe(false);
});

test("recent compute modules list the viewed module", async () => {
	const { deployedAppRid: rid } = await (await create("cm recent")).json();
	await gql("Status", statusQuery, { rid });
	const recents = (
		await gql(
			"Landing",
			"query Landing($limit: Int!) { recents(filter: {resourceTypes: [DEPLOYED_APPLICATION], types: [RESOURCE]}, limit: $limit) { recent { ... on ResourceMetadata { rid name } } } }",
			{ limit: 10 },
		)
	).recents;
	expect(recents[0].recent).toMatchObject({ rid, name: "cm recent" });
});

const fullConfig = {
	computationParameters: {
		type: "computationParamsV1",
		computationParamsV1: {
			runtime: "COMPUTE_MODULE_RUNTIME_V1",
			authMode: "SCOPED_USER_TOKEN",
			foundryDataAccess: true,
			expectedMaxResultSizeMb: 64,
			forwarderSidecarResources: {
				cpu: { request: "0.2", resourceType: { type: "cpu", cpu: {} } },
				memory: {
					request: "1G",
					limit: "4G",
					resourceType: { type: "memory", memory: {} },
				},
			},
			foundryContainerizedApplication: {
				containers: [
					{
						name: "main",
						image: {
							name: "demo/worker",
							tagOrDigest: { type: "tag", tag: "1.0.0" },
							imagePullMetadata: {
								type: "foundryArtifacts",
								foundryArtifacts: { artifactsRepoRid: "ri.artifacts.main.repository.r1" },
							},
						},
						additionalConfig: {
							env: [{ name: "MODE", value: "fast" }],
							resources: [
								{ request: "0.5", resourceType: { type: "cpu", cpu: {} } },
								{
									request: "2G",
									limit: "6G",
									resourceType: { type: "memory", memory: {} },
								},
								{
									request: "1",
									limit: "1",
									resourceType: { type: "gpu", gpu: { vendor: "NVIDIA", type: "A10G" } },
								},
							],
							volumeMounts: [{ volumeName: "conf", mountPath: "/etc/conf" }],
							commands: ["/bin/run"],
							arguments: ["--verbose"],
							sharedMemory: { limit: "512M" },
							kubernetesReadinessProbe: {
								type: "execProbe",
								execProbe: { command: ["echo", "ok"], timeoutSeconds: 5 },
							},
							kubernetesLivenessProbe: {
								type: "httpProbe",
								httpProbe: {
									path: "/healthz",
									port: 8080,
									header: { name: "X-Probe", value: "1" },
									timeoutSeconds: 2,
								},
							},
						},
						telemetrySpec: {
							logFormat: { type: "plaintext" },
							logOutputSource: {
								type: "logFiles",
								logFiles: { directoryPath: "/var/log", filePathPatterns: ["*.log"] },
							},
						},
					},
				],
				volumes: [
					{
						name: "conf",
						type: {
							type: "contentDirectory",
							contentDirectory: {
								files: { "a.txt": { type: "plaintext", plaintext: "hello" } },
							},
						},
					},
					{
						name: "state",
						type: {
							type: "persistentVolume",
							persistentVolume: { storageSize: "10G" },
						},
					},
				],
			},
		},
	},
	runtimeParameters: {
		type: "runtimeParamsV1",
		runtimeParamsV1: {
			scalingConfig: {
				minReplicas: 2,
				maxReplicas: 5,
				concurrencyLimit: 4,
				scaleUpDelay: "PT30S",
				scaleDownDelay: "PT5M",
				scaleUpLoadThreshold: 0.8,
				scaleDownLoadThreshold: 0.2,
				timeBasedMinMaxReplicaOverrides: [
					{
						minReplicas: 3,
						maxReplicas: 9,
						days: ["MONDAY", "TUESDAY"],
						timeRange: {
							zoneId: "Europe/Berlin",
							startInclusive: { hour: 9, minute: 30 },
							endExclusive: { hour: 17, minute: 0 },
						},
					},
				],
			},
			maxAllowedDurationMinutes: 720,
			backendGroupTerminationConfig: {
				moduleUnresponsiveTerminationThreshold: 20,
				runningModuleUnresponsiveThreshold: 2,
				runningModuleResponsivenessPeriod: 6,
			},
			foundryServiceAccess: ["CATALOG"],
			networkPolicies: ["ri.network.main.policy.p1"],
		},
	},
};

test("rest round-trips containers, volumes, probes, resources and scaling", async () => {
	const { deployedAppRid: rid } = await (await create("cm full")).json();
	expect((await rest("PUT", `/deployed-apps/${rid}`, fullConfig)).status).toBe(
		204,
	);
	const read = await (await rest("GET", `/deployed-apps/${rid}`)).json();
	const v1 = read.computationParameters.computationParamsV1;
	expect(v1.runtime).toBe("COMPUTE_MODULE_RUNTIME_V1");
	expect(v1.foundryDataAccess).toBe(true);
	expect(v1.expectedMaxResultSizeMb).toBe(64);
	expect(v1.forwarderSidecarResources.memory).toMatchObject({
		request: "1G",
		limit: "4G",
	});
	const container = v1.foundryContainerizedApplication.containers[0];
	expect(container.image.imagePullMetadata.foundryArtifacts).toEqual({
		artifactsRepoRid: "ri.artifacts.main.repository.r1",
	});
	expect(container.image.tagOrDigest).toEqual({ type: "tag", tag: "1.0.0" });
	expect(container.additionalConfig.env).toEqual([
		{ name: "MODE", value: "fast" },
	]);
	expect(container.additionalConfig.resources).toEqual([
		{ request: "0.5", limit: undefined, resourceType: { type: "cpu", cpu: {} } },
		{
			request: "2G",
			limit: "6G",
			resourceType: { type: "memory", memory: {} },
		},
		{
			request: "1",
			limit: "1",
			resourceType: { type: "gpu", gpu: { vendor: "NVIDIA", type: "A10G" } },
		},
	]);
	expect(container.additionalConfig.volumeMounts).toEqual([
		{ volumeName: "conf", mountPath: "/etc/conf" },
	]);
	expect(container.additionalConfig.commands).toEqual(["/bin/run"]);
	expect(container.additionalConfig.arguments).toEqual(["--verbose"]);
	expect(container.additionalConfig.sharedMemory).toEqual({ limit: "512M" });
	expect(container.additionalConfig.kubernetesReadinessProbe).toEqual({
		type: "execProbe",
		execProbe: { command: ["echo", "ok"], timeoutSeconds: 5 },
	});
	expect(container.additionalConfig.kubernetesLivenessProbe).toEqual({
		type: "httpProbe",
		httpProbe: {
			path: "/healthz",
			port: 8080,
			header: { name: "X-Probe", value: "1" },
			timeoutSeconds: 2,
		},
	});
	expect(container.telemetrySpec).toEqual({
		logFormat: { type: "plaintext" },
		logOutputSource: {
			type: "logFiles",
			logFiles: { directoryPath: "/var/log", filePathPatterns: ["*.log"] },
		},
	});
	expect(v1.foundryContainerizedApplication.volumes).toMatchObject([
		{
			name: "conf",
			type: {
				type: "contentDirectory",
				contentDirectory: {
					files: { "a.txt": { type: "plaintext", plaintext: "hello" } },
				},
			},
		},
		{
			name: "state",
			type: { type: "persistentVolume", persistentVolume: { storageSize: "10G" } },
		},
	]);
	const runtime = read.runtimeParameters.runtimeParamsV1;
	expect(runtime.scalingConfig).toMatchObject({
		minReplicas: 2,
		maxReplicas: 5,
		concurrencyLimit: 4,
		scaleUpDelay: "PT30S",
		scaleDownDelay: "PT5M",
		scaleUpLoadThreshold: 0.8,
		scaleDownLoadThreshold: 0.2,
	});
	expect(runtime.scalingConfig.timeBasedMinMaxReplicaOverrides[0]).toEqual({
		minReplicas: 3,
		maxReplicas: 9,
		days: ["MONDAY", "TUESDAY"],
		timeRange: {
			zoneId: "Europe/Berlin",
			startInclusive: { hour: 9, minute: 30 },
			endExclusive: { hour: 17, minute: 0 },
		},
	});
	expect(runtime.maxAllowedDurationMinutes).toBe(720);
	expect(runtime.backendGroupTerminationConfig).toEqual({
		moduleUnresponsiveTerminationThreshold: 20,
		runningModuleUnresponsiveThreshold: 2,
		runningModuleResponsivenessPeriod: 6,
	});
	expect(runtime.networkPolicies).toEqual(["ri.network.main.policy.p1"]);
});

test("graphql exposes the full container config, volumes and overrides", async () => {
	const { deployedAppRid: rid } = await (await create("cm full gql")).json();
	await rest("PUT", `/deployed-apps/${rid}`, fullConfig);
	const query = `query Full($rid: RID!) {
  resourceMetadata(rid: $rid) {
    resource {
      ... on DeployedApplication {
        computationParameters {
          ... on DeployedApplicationComputationParamsV1 {
            runtime
            foundryDataAccess
            expectedMaxResultSizeMb
            forwarderResources { cpu { request limit } memory { request limit } }
            foundryContainerizedApplication {
              containers {
                additionalConfig {
                  environmentVariables { name value }
                  resources { cpuResource { request } memoryResource { request limit } gpuResource { request limit vendor type } }
                  volumeMounts { volumeName mountPath }
                  commands
                  arguments
                  sharedMemory { limit }
                  kubernetesReadinessProbe { ... on ContainerizedApplicationExecProbe { command timeoutSeconds } }
                  kubernetesLivenessProbe { ... on ContainerizedApplicationHttpProbe { path port header { name value } timeoutSeconds } }
                }
                telemetry { logFormat logOutputSource { ... on ContainerizedApplicationContainerTelemetryOutput_Files { directory filePathPatterns } } }
              }
              volumes {
                name
                volumeType {
                  ... on ContainerizedApplicationVolumeType_ContentDirectory { files { fileName fileContent { ... on ContainerizedApplicationVolume_FileContentPlaintext { plaintext } } } }
                  ... on ContainerizedApplicationVolumeType_PersistentVolume { storageSize }
                }
              }
            }
          }
        }
        runtimeParameters {
          ... on DeployedApplicationRuntimeParamsV1 {
            scalingConfig {
              scaleUpDelay
              scaleDownDelay
              scaleUpLoadThreshold
              scaleDownLoadThreshold
              timeBasedMinMaxReplicaOverrides { overrides { minReplicas maxReplicas days timeRange { zoneId startInclusive { hour minute } endExclusive { hour minute } } } }
            }
            backendGroupTerminationConfig {
              moduleUnresponsiveTerminationThresholdMinutes
              runningModuleUnresponsiveThresholdMinutes
              runningModuleResponsivenessPeriodMinutes
            }
          }
        }
      }
    }
  }
}`;
	const loaded = (await gql("Full", query, { rid })).resourceMetadata.resource;
	const params = loaded.computationParameters;
	expect(params.runtime).toBe("COMPUTE_MODULE_RUNTIME_V1");
	expect(params.foundryDataAccess).toBe(true);
	expect(params.expectedMaxResultSizeMb).toBe(64);
	expect(params.forwarderResources.cpu).toMatchObject({ request: "0.2" });
	const config =
		params.foundryContainerizedApplication.containers[0].additionalConfig;
	expect(config.environmentVariables).toMatchObject([
		{ name: "MODE", value: "fast" },
	]);
	expect(config.resources.gpuResource).toMatchObject({
		request: "1",
		limit: "1",
		vendor: "NVIDIA",
		type: "A10G",
	});
	expect(config.resources.memoryResource).toMatchObject({
		request: "2G",
		limit: "6G",
	});
	expect(config.volumeMounts).toMatchObject([
		{ volumeName: "conf", mountPath: "/etc/conf" },
	]);
	expect(config.commands).toEqual(["/bin/run"]);
	expect(config.sharedMemory).toMatchObject({ limit: "512M" });
	expect(config.kubernetesReadinessProbe).toMatchObject({
		command: ["echo", "ok"],
		timeoutSeconds: 5,
	});
	expect(config.kubernetesLivenessProbe).toMatchObject({
		path: "/healthz",
		port: 8080,
		header: { name: "X-Probe", value: "1" },
	});
	const telemetry =
		params.foundryContainerizedApplication.containers[0].telemetry;
	expect(telemetry.logFormat).toBe("PLAINTEXT");
	expect(telemetry.logOutputSource).toMatchObject({
		directory: "/var/log",
		filePathPatterns: ["*.log"],
	});
	expect(
		params.foundryContainerizedApplication.volumes[0].volumeType.files,
	).toMatchObject([{ fileName: "a.txt", fileContent: { plaintext: "hello" } }]);
	expect(
		params.foundryContainerizedApplication.volumes[1].volumeType.storageSize,
	).toBe("10G");
	const scaling = loaded.runtimeParameters.scalingConfig;
	expect(scaling.scaleUpDelay).toBe("PT30S");
	expect(scaling.scaleDownLoadThreshold).toBe(0.2);
	expect(scaling.timeBasedMinMaxReplicaOverrides.overrides[0]).toMatchObject({
		minReplicas: 3,
		maxReplicas: 9,
		days: ["MONDAY", "TUESDAY"],
		timeRange: { zoneId: "Europe/Berlin", startInclusive: { hour: 9, minute: 30 } },
	});
	expect(loaded.runtimeParameters.backendGroupTerminationConfig).toMatchObject({
		moduleUnresponsiveTerminationThresholdMinutes: 20,
		runningModuleUnresponsiveThresholdMinutes: 2,
		runningModuleResponsivenessPeriodMinutes: 6,
	});
});
