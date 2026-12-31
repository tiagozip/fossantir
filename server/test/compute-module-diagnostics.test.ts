import { expect, test } from "bun:test";
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runtimeKind } from "../lib/container-runtime";
import artifacts from "../services/artifacts";
import deployedApps from "../services/deployed-apps";
import gateway from "../services/graphql-gateway";
import telemetry from "../services/foundry-telemetry-service";

process.env.FOSSANTIR_CONTAINER_RUNTIME = "bwrap";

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

const artifactsCall = async (
	method: string,
	suffix: string,
	value?: unknown,
	init: RequestInit = {},
) => {
	const url = new URL(`http://localhost/artifacts/api${suffix}`);
	const req = new Request(url, {
		method,
		...init,
		body: init.body ?? (method === "GET" ? undefined : JSON.stringify(value)),
	});
	const response = await artifacts.handle({
		req,
		url,
		path: url.pathname,
		method,
		body: async () => value ?? {},
	});
	if (!response) throw new Error(`unhandled ${method} ${suffix}`);
	return response;
};

const metricQuery = async (rid: string, body: unknown) => {
	const url = new URL(
		`http://localhost/foundry-telemetry-service/api/containers/${encodeURIComponent(rid)}/metrics/expression`,
	);
	const response = await telemetry.handle({
		req: new Request(url, { method: "POST" }),
		url,
		path: url.pathname,
		method: "POST",
		body: async () => body,
	});
	if (!response) throw new Error("telemetry did not handle the query");
	return await response.json();
};

const dockerArchive = (script: string) => {
	const staging = mkdtempSync(join(tmpdir(), "fossantir-cm-image-"));
	const layer = join(staging, "layer");
	mkdirSync(join(layer, "bin"), { recursive: true });
	mkdirSync(join(layer, "lib", "x86_64-linux-gnu"), { recursive: true });
	mkdirSync(join(layer, "lib64"), { recursive: true });
	writeFileSync(join(layer, "bin", "busybox"), readFileSync("/bin/busybox"), {
		mode: 0o755,
	});
	for (const name of ["libc.so.6", "libresolv.so.2"])
		writeFileSync(
			join(layer, "lib", "x86_64-linux-gnu", name),
			readFileSync(`/lib/x86_64-linux-gnu/${name}`),
		);
	writeFileSync(
		join(layer, "lib64", "ld-linux-x86-64.so.2"),
		readFileSync("/lib64/ld-linux-x86-64.so.2"),
		{ mode: 0o755 },
	);
	for (const applet of ["sh", "echo", "cat", "sleep", "env"])
		Bun.spawnSync(["ln", "-sf", "busybox", join(layer, "bin", applet)]);
	const bundle = join(staging, "bundle");
	mkdirSync(bundle, { recursive: true });
	Bun.spawnSync(["tar", "-cf", join(bundle, "layer.tar"), "-C", layer, "."]);
	writeFileSync(
		join(bundle, "config.json"),
		JSON.stringify({
			architecture: "amd64",
			os: "linux",
			config: {
				Env: ["PATH=/bin"],
				Entrypoint: ["/bin/sh", "-c"],
				Cmd: [script],
				WorkingDir: "/",
			},
		}),
	);
	writeFileSync(
		join(bundle, "manifest.json"),
		JSON.stringify([
			{
				Config: "config.json",
				RepoTags: ["demo/worker:1.0.0"],
				Layers: ["layer.tar"],
			},
		]),
	);
	const archive = join(staging, "image.tar");
	Bun.spawnSync(["tar", "-cf", archive, "-C", bundle, "."]);
	const bytes = new Uint8Array(readFileSync(archive));
	rmSync(staging, { recursive: true, force: true });
	return bytes;
};

const pushImage = async (script: string) => {
	const name = `cm-diag-repo-${crypto.randomUUID().slice(0, 8)}`;
	const { artifactsRepositoryRid: rid } = await (
		await artifactsCall("PUT", "/repositories", {
			name,
			parentCompassRid: projectRid,
			markings: [],
			classifications: [],
		})
	).json();
	const { token } = await (
		await artifactsCall("GET", `/repositories/${rid}/docker/token`)
	).json();
	const pushed = await artifactsCall(
		"PUT",
		`/repositories/${rid}/contents/release/docker/demo/worker/1.0.0.tar`,
		undefined,
		{
			headers: { "x-artifacts-token": token },
			body: dockerArchive(script),
		},
	);
	expect(pushed.status).toBe(200);
	return rid;
};

const diagnosticsQuery = `query Diagnostics($rid: RID!, $branchName: String!, $moduleId: UUID!) {
  resourceMetadata(rid: $rid) {
    resource {
      __typename
      ... on DeployedApplication {
        branch(name: $branchName) {
          module(moduleId: $moduleId) {
            id
            state
            reason
            branch { name }
            moduleDiagnosticInfo {
              replicaPhase
              reason
              message
              containerStatuses { containerName state reason message }
            }
          }
        }
        defaultBranch {
          status {
            currentReplicaSet {
              state
              totalReplicas
              responsiveReplicas
              images { name tagOrDigest { value } }
              replicas {
                id
                state { state reason computeServiceReplicaId computeServicePodId }
              }
            }
          }
        }
      }
    }
  }
}`;

const configure = async (rid: string, repositoryRid: string) => {
	const response = await rest("PUT", `/deployed-apps/${rid}`, {
		computationParameters: {
			type: "computationParamsV1",
			computationParamsV1: {
				authMode: "NONE",
				foundryContainerizedApplication: {
					volumes: [
						{
							name: "conf",
							volumeType: {
								type: "contentDirectory",
								contentDirectory: {
									files: [
										{
											fileName: "greeting.txt",
											fileContent: {
												type: "plaintext",
												plaintext: "hello from a volume",
											},
										},
									],
								},
							},
						},
					],
					containers: [
						{
							name: "main",
							image: {
								name: "demo/worker",
								tagOrDigest: { type: "tag", tag: "1.0.0" },
								imagePullMetadata: {
									type: "foundryArtifacts",
									foundryArtifacts: { artifactsRepoRid: repositoryRid },
								},
							},
							additionalConfig: {
								environmentVariables: [{ name: "MODE", value: "diagnostics" }],
								volumeMounts: [{ volumeName: "conf", mountPath: "/conf" }],
								commands: [],
								arguments: [],
								resources: [
									{
										resourceType: { type: "cpu", cpu: {} },
										request: "0.1",
										limit: "0.5",
									},
									{
										resourceType: { type: "memory", memory: {} },
										request: "64M",
										limit: "256M",
									},
								],
							},
						},
					],
				},
			},
		},
	});
	expect(response.status).toBe(204);
};

const settle = async (
	rid: string,
	moduleId: string,
	want: (body: any) => boolean,
) => {
	for (let attempt = 0; attempt < 120; attempt++) {
		const body = await (
			await rest("GET", `/deployed-apps/${rid}/master/${moduleId}/diagnostics`)
		).json();
		if (want(body)) return body;
		await Bun.sleep(100);
	}
	throw new Error("diagnostics never reached the wanted state");
};

const create = async (name: string) =>
	await (
		await rest("POST", "/deployed-apps", {
			parentFolderRid: projectRid,
			displayName: name,
			telemetrySessionTags: [],
		})
	).json();

test("diagnostics reports no replicas while the module is stopped", async () => {
	const { deployedAppRid: rid } = await create("cm diag stopped");
	const body = await (
		await rest(
			"GET",
			`/deployed-apps/${rid}/master/${crypto.randomUUID()}/diagnostics`,
		)
	).json();
	expect(body).toMatchObject({
		branch: "master",
		replicaPhase: "NOT_RUNNING",
		reason: "Stopped",
		replicas: [],
		containerStatuses: [],
		logs: [],
	});
});

test("diagnostics reports an image pull failure when no artifact matches", async () => {
	const { deployedAppRid: rid } = await create("cm diag no image");
	await configure(rid, "ri.artifacts.main.repository.missing");
	await rest("POST", `/deployed-apps/${rid}/start`);
	const body = await (
		await rest("GET", `/deployed-apps/${rid}/master/all/diagnostics`)
	).json();
	expect(body.replicas).toHaveLength(1);
	expect(body.containerStatuses[0]).toMatchObject({
		containerName: "main",
		state: "WAITING",
		reason: "ErrImagePull",
	});
	expect(body.replicaPhase).toBe("PENDING");
	await rest("POST", `/deployed-apps/${rid}/stop`);
});

test.if(runtimeKind() === "bwrap")(
	"diagnostics reports running replicas, container logs and metrics for a real container",
	async () => {
		const repositoryRid = await pushImage(
			'echo "MODE=$MODE"; cat /conf/greeting.txt; sleep 30',
		);
		const { deployedAppRid: rid } = await create("cm diag running");
		await configure(rid, repositoryRid);
		await rest("POST", `/deployed-apps/${rid}/start`);
		try {
			const body = await settle(
				rid,
				"all",
				(value) => value.logs.length >= 2 && value.replicaPhase === "RUNNING",
			);
			expect(body.replicas).toHaveLength(1);
			const replica = body.replicas[0];
			expect(replica.state).toMatchObject({
				state: "ACTIVE",
				reason: "Running",
				computeServiceReplicaId: replica.id,
			});
			expect(replica.state.computeServicePodId).toContain(replica.id);
			expect(body.containerStatuses[0]).toMatchObject({
				containerName: "main",
				state: "RUNNING",
			});
			expect(body.logs.map((line: any) => line.message)).toEqual([
				"MODE=diagnostics",
				"hello from a volume",
			]);
			expect(body.logs[0]).toMatchObject({
				containerName: "main",
				stream: "STDOUT",
				replicaId: replica.id,
			});

			const scoped = await (
				await rest(
					"GET",
					`/deployed-apps/${rid}/master/${replica.id}/diagnostics`,
				)
			).json();
			expect(scoped.replicas).toHaveLength(1);
			expect(scoped.replicas[0].id).toBe(replica.id);

			const resource = (
				await gql("Diagnostics", diagnosticsQuery, {
					rid,
					branchName: "master",
					moduleId: replica.id,
				})
			).resourceMetadata.resource;
			expect(resource.branch.module).toMatchObject({
				id: replica.id,
				state: "ACTIVE",
				branch: { name: "master" },
				moduleDiagnosticInfo: {
					replicaPhase: "RUNNING",
					containerStatuses: [{ containerName: "main", state: "RUNNING" }],
				},
			});
			const set = resource.defaultBranch.status.currentReplicaSet;
			expect(set).toMatchObject({
				state: "ACTIVE",
				totalReplicas: 1,
				responsiveReplicas: 1,
			});
			expect(set.images).toMatchObject([
				{ name: "demo/worker", tagOrDigest: { value: "1.0.0" } },
			]);
			expect(set.replicas).toHaveLength(1);
			expect(set.replicas[0].state.computeServicePodId).toBe(
				replica.state.computeServicePodId,
			);

			const pod = replica.state.computeServicePodId;
			const limits = await metricQuery(`${rid}:container`, {
				sessionTags: [],
				fromInclusive: Date.now() - 6e5,
				toExclusive: Date.now() + 6e4,
				stepSize: 6e4,
				queryExpression: {
					type: "aggregation",
					aggregation: {
						aggregationType: "MAX",
						groupBy: ["container"],
						subQuery: {
							type: "series",
							series: {
								metricName: "kube_pod_container_resource_limits",
								tags: [
									{ key: "pod", value: pod },
									{ key: "resource", value: "memory" },
								],
							},
						},
					},
				},
			});
			expect(limits.results[0].values.at(-1).value).toBe(256e6);

			const memory = await metricQuery(`${rid}:container`, {
				sessionTags: [],
				fromInclusive: Date.now() - 6e5,
				toExclusive: Date.now() + 6e4,
				stepSize: 6e4,
				queryExpression: {
					type: "aggregation",
					aggregation: {
						aggregationType: "MAX",
						groupBy: ["container"],
						subQuery: {
							type: "series",
							series: {
								metricName: "container_memory_usage_bytes",
								tags: [{ key: "pod", value: pod }],
							},
						},
					},
				},
			});
			expect(memory.results[0].values.at(-1).value).toBeGreaterThan(0);

			const history = await (
				await rest(
					"POST",
					`/deployed-apps/${rid}/master/replica-history/${encodeURIComponent(
						(
							await (
								await rest(
									"GET",
									`/deployed-apps/${rid}/deployed-app-run-status`,
								)
							).json()
						).runRid,
					)}`,
				)
			).json();
			expect(history.replicas).toMatchObject([
				{ id: replica.id, state: "ACTIVE", computeServicePodId: pod },
			]);
		} finally {
			await rest("POST", `/deployed-apps/${rid}/stop`);
		}

		const after = await (
			await rest("GET", `/deployed-apps/${rid}/master/all/diagnostics`)
		).json();
		expect(after).toMatchObject({ replicaPhase: "NOT_RUNNING", replicas: [] });
	},
	60000,
);
