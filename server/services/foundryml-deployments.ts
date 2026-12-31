import { kvGet } from "../db";
import { assertAccess, READ, WRITE } from "../lib/access";
import { invalidArgument, resourceNotFound } from "../lib/conjure";
import { computeSettings } from "../lib/compute";
import { configs, objectiveByRid, submissions } from "../lib/objectives";
import { persistentMap } from "../lib/persistent-state";
import { me } from "../lib/store";
import { type Ctx, json, type Service } from "../router";

type Json = Record<string, any>;
type Deployment = {
	deploymentRid: string;
	objectiveRid: string;
	name: string;
	description: string;
	deploymentSystem?: Json;
	subscriptionType?: Json;
	lastUpdatedAt?: string;
	lastUpdatedBy?: string;
	enabled: boolean;
	inputDataset: unknown;
	runtimeConfiguration: unknown;
	expirationDate: string | null;
	functionRid: string | null;
	functionVersion: number | string;
	runs: number;
	createdAt: string;
	createdBy: string;
	[key: string]: unknown;
};

const prefix = "/foundry-ml/api/deployment/management/v1";
const { map: deployments, save } = await persistentMap<string, Deployment>(
	"foundryml-deployments",
	"deployments",
);

const noContent = () => new Response(null, { status: 204 });
const missing = (rid: string) =>
	resourceNotFound("Deployment:DeploymentNotFound", { deploymentRid: rid });
const scalar = (value: unknown, key: string) =>
	typeof value === "string" ? value : String((value as Json | null)?.[key] ?? "");

const backingSubmission = ({ objectiveRid, subscriptionType }: Deployment) => {
	const wanted = subscriptionType?.type === "singleSubmission" ? scalar(subscriptionType.singleSubmission, "submissionRid") : undefined;
	const submission = submissions.find((item) => item.objectiveRid === objectiveRid && item.rid === wanted);
	return submission ? { type: "submission", submission: { submission } } : { type: "none", none: {} };
};

const systemOf = (deployment: Deployment) => {
	const system = deployment.deploymentSystem ?? { type: "batch", batch: { inputDataset: deployment.inputDataset } };
	if (system.type !== "live" || !deployment.functionRid) return system;
	return { ...system, live: { ...system.live, functionVersionLocator: { functionRid: deployment.functionRid, functionVersion: String(deployment.functionVersion) } } };
};

const view = (deployment: Deployment) => ({
	...deployment,
	status: deployment.enabled ? "ENABLED" : "DISABLED",
	deploymentSystem: systemOf(deployment),
	subscriptionType: deployment.subscriptionType ?? { type: "none", none: {} },
	creationUserId: deployment.createdBy,
	creationDate: deployment.createdAt,
	lastUpdatedUserId: deployment.lastUpdatedBy ?? deployment.createdBy,
	lastUpdatedDate: deployment.lastUpdatedAt ?? deployment.createdAt,
	upgradeStatus: { type: "none", none: {} },
	currentBackingSubmission: null,
	targetBackingSubmission: backingSubmission(deployment),
});

const touch = async (deployment: Deployment) => {
	deployment.lastUpdatedAt = new Date().toISOString();
	deployment.lastUpdatedBy = me.id;
	await save();
};

const handle = async ({ path, method, body }: Ctx) => {
	const parts = path.slice(prefix.length).split("/").filter(Boolean).map(decodeURIComponent);

	if (parts[0] === "configuration" && parts[1] === "computeServiceProfiles" && method === "GET") {
		const settings = await computeSettings();
		const persisted = await kvGet<typeof settings.workloads>("compute-providers", "settings");
		const workloads = { ...settings.workloads, ...persisted };
		return json({ profiles: settings.providers.filter((provider) => provider.configured).map((provider) => ({ name: provider.id, gpu: provider.gpus.length, endpoints: provider.endpoints, workloads: Object.keys(workloads).filter((key) => workloads[key as keyof typeof workloads] === provider.id) })) });
	}

	if (parts[0] === "deployments") {
		const deployment = deployments.get(parts[1]);
		if (!deployment) return parts[1] ? missing(parts[1]) : undefined;
		await assertAccess(deployment.objectiveRid, method === "GET" ? READ : WRITE);
		if (method === "GET" && parts[2] === "details" && parts[3] === "v5") return json(view(deployment));
		if (method === "PUT" && parts[2] === "expirationDate") {
			deployment.expirationDate = scalar(await body(), "expirationDate") || null;
			await touch(deployment);
			return noContent();
		}
		return undefined;
	}

	if (parts[0] !== "objective" || !parts[1]) return undefined;
	const objectiveRid = parts[1];
	const section = parts[2];
	const ofObjective = () => [...deployments.values()].filter((item) => item.objectiveRid === objectiveRid);

	if (section === "deployments" && method === "POST" && parts[3] === "create" && parts[4] === "v2") {
		if (!objectiveByRid(objectiveRid)) return resourceNotFound("Objective:ObjectiveNotFound", { objectiveRid });
		const input = (await body()) ?? {};
		const deployment: Deployment = {
			...input,
			deploymentRid: `ri.foundry-ml-live.main.deployment.${crypto.randomUUID()}`,
			objectiveRid,
			name: String(input.name ?? "Untitled deployment"),
			description: String(input.description ?? ""),
			enabled: true,
			inputDataset: input.inputDataset ?? null,
			runtimeConfiguration: input.runtimeConfiguration ?? null,
			expirationDate: null,
			functionRid: null,
			functionVersion: 0,
			runs: 0,
			createdAt: new Date().toISOString(),
			createdBy: me.id,
		};
		deployments.set(deployment.deploymentRid, deployment);
		await save();
		return json(view(deployment));
	}
	if (section === "deployments" && method === "GET" && parts[3] === "v4")
		return json(ofObjective().map(view));
	if (section === "deployments" && method === "GET" && parts[3] === "external")
		return json([...new Set(ofObjective().flatMap(({ deploymentSystem }) => deploymentSystem?.type === "external" && typeof deploymentSystem.external?.serviceIdentifier === "string" ? [deploymentSystem.external.serviceIdentifier] : []))].map((serviceIdentifier) => ({ serviceIdentifier, canCreateTarget: true })));
	if (section === "execution-plan" && method === "POST" && parts[3] === "v2") {
		const input = (await body()) ?? {};
		const submission = submissions.find((item) => item.objectiveRid === objectiveRid && item.rid === input.submissionRid);
		const datasetRid = input.inputDatasetRid ?? input.inputDataset?.datasetRid ?? configs.get(objectiveRid)?.evaluationDatasetRid;
		return json({ objectiveRid, steps: [
			...(datasetRid ? [{ type: "load-input", datasetRid }] : []),
			...(submission ? [{ type: "predict", modelRid: submission.modelRid, modelVersionRid: submission.modelVersionRid }] : []),
			...(objectiveByRid(objectiveRid) ? [{ type: "publish", objectiveRid }] : []),
		], resolvedAt: new Date().toISOString() });
	}
	if (section !== "deployments" || !parts[3]) return undefined;

	const deployment = deployments.get(parts[3]);
	if (!deployment || deployment.objectiveRid !== objectiveRid) return missing(parts[3]);
	const action = parts[4];

	if (!action && method === "DELETE") {
		deployments.delete(deployment.deploymentRid);
		await save();
		return noContent();
	}
	if (!action && method === "POST") {
		deployment.runs += 1;
		await touch(deployment);
		return noContent();
	}
	if (method === "GET" && action === "configuration") return json(deployment.runtimeConfiguration);
	if (method === "GET" && action === "external" && parts[5] === "executorStatus")
		return json({ status: deployment.enabled ? deployment.runs ? "REQUESTED" : "READY" : "DISABLED", provider: (deployment.runtimeConfiguration as Json | null)?.provider ?? "local", runs: deployment.runs });
	if (method === "POST" && action === "function") {
		const input = (await body()) ?? {};
		const version = parts[5] ? input.version : input.functionVersionParameters?.version;
		if (typeof version !== "string" || !version.trim()) return invalidArgument("Default:InvalidArgument", { version });
		deployment.functionRid = parts[5] ?? `ri.function-registry.main.function.${crypto.randomUUID()}`;
		deployment.functionVersion = version.trim();
		await touch(deployment);
		return json({ functionVersionLocator: { functionRid: deployment.functionRid, functionVersion: deployment.functionVersion } });
	}
	if (method !== "PUT") return undefined;

	if (action === "enable" || action === "disable") deployment.enabled = action === "enable";
	else if (action === "name") deployment.name = scalar(await body(), "name");
	else if (action === "description") deployment.description = scalar(await body(), "description");
	else if (action === "inputDataset") deployment.inputDataset = (await body()) ?? null;
	else if (action === "configuration") deployment.runtimeConfiguration = (await body()) ?? null;
	else return undefined;

	await touch(deployment);
	return noContent();
};

export default { name: "foundryml-deployments", prefix, handle } satisfies Service;
