import { kvGet, kvSet, migrate } from "../db";
import { invalidArgument } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";

const prefix = "/stemma-pull-request/api/policy";
const namespace = "stemma-branch-policy";
const key = (repo: string, branch: string) => JSON.stringify([repo, branch]);
export const readPolicy = async (repo: string, branch: string) => (await kvGet(namespace, key(repo, branch))) ?? {};

type Locator = { repositoryRid: string; branch: string };
const isLocator = (value: unknown): value is Locator => {
	const locator = value as Partial<Locator> | null;
	return typeof locator?.repositoryRid === "string" && typeof locator.branch === "string";
};

export default {
	name: "branch-policy",
	prefix,
	async handle({ path, method, body }) {
		const rest = path.slice(prefix.length);
		if (method === "POST" && rest === "/json/batch") {
			const input = await body();
			const requests: unknown = Array.isArray(input) ? input : input?.requests;
			if (!Array.isArray(requests) || !requests.every(isLocator)) return invalidArgument("Stemma:InvalidArguments");
			return json(await Promise.all(requests.map(async ({ repositoryRid, branch }) => ({ repositoryRid, branch, policy: await readPolicy(repositoryRid, branch) }))));
		}
		const match = /^\/([^/]+)\/([^/]+)(?:\/json)?$/.exec(rest);
		if (!match) return undefined;
		const repo = decodeURIComponent(match[1]);
		if (!repo.startsWith("ri.")) return undefined;
		const branch = decodeURIComponent(match[2]);
		if (method === "GET") return json(await readPolicy(repo, branch));
		if (method !== "PUT") return undefined;
		if (!currentUser().isAdmin) return json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, 403);
		const policy: unknown = await body();
		if (!policy || typeof policy !== "object" || Array.isArray(policy)) return invalidArgument("Stemma:InvalidArguments");
		await migrate();
		await kvSet(namespace, key(repo, branch), policy);
		return new Response(null, { status: 204 });
	},
} satisfies Service;
