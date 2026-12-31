import { assertAccess, READ, WRITE } from "../lib/access";
import { persistentMap } from "../lib/persistent-state";
import { invalidArgument, resourceNotFound } from "../lib/conjure";
import { type Ctx, json, type Service } from "../router";
import { deployments } from "./code-workspaces";

type Transform = { definition: unknown; updatedAt: string };
const prefix = "/foundry-container-service/api";
const { map, save } = await persistentMap<string, Transform>(
	"foundry-container-service",
	"transforms",
);
const key = (deploymentRid: string, transformId: string) =>
	`${encodeURIComponent(deploymentRid)}:${encodeURIComponent(transformId)}`;
const missing = (deploymentRid: string, transformId: string) =>
	resourceNotFound("Default:NotFound", { deploymentRid, transformId });

export default {
	name: "container-transforms",
	prefix,
	async handle({ path, method, body }: Ctx) {
		const match = path
			.slice(prefix.length)
			.match(/^\/deployments\/([^/]+)\/transforms(?:\/([^/]+))?$/);
		if (!match) return undefined;
		const deploymentRid = decodeURIComponent(match[1]);
		const transformId = match[2] && decodeURIComponent(match[2]);
		const deployment = deployments.find((entry) => entry.deploymentRid === deploymentRid);
		if (!deployment) return resourceNotFound("Default:NotFound", { deploymentRid });
		await assertAccess(deployment.containerRid, method === "GET" ? READ : WRITE);
		if (!transformId && method === "GET") {
			const transforms = Object.fromEntries(
				[...map.entries()]
					.filter(([savedKey]) => savedKey.startsWith(`${encodeURIComponent(deploymentRid)}:`))
					.map(([savedKey, transform]) => [decodeURIComponent(savedKey.slice(savedKey.indexOf(":") + 1)), transform.definition]),
			);
			return json({ transforms });
		}
		if (!transformId) return undefined;
		const savedKey = key(deploymentRid, transformId);
		if (method === "GET") {
			const transform = map.get(savedKey);
			return transform ? json(transform) : missing(deploymentRid, transformId);
		}
		if (method === "POST") {
			const input = await body();
			const definition = input && Object.hasOwn(input, "definition") ? input.definition : input;
			if (!definition || typeof definition !== "object" || Array.isArray(definition))
				return invalidArgument("Default:InvalidArgument", { field: "definition" });
			const transform = {
				definition,
				updatedAt: new Date().toISOString(),
			};
			map.set(savedKey, transform);
			await save();
			return json(transform);
		}
		if (method === "DELETE") {
			if (!map.delete(savedKey)) return missing(deploymentRid, transformId);
			await save();
			return new Response(null, { status: 204 });
		}
		return undefined;
	},
} satisfies Service;
