import { authorize, deniedResponse, governedRid } from "../lib/access";
import { resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";
import { issueShortLivedToken } from "./multipass";

const prefix = "/multipass/api/tokens/resource";
const lifetimeSeconds = 300;

export default {
	name: "resource-token",
	prefix,
	async handle({ path, method }) {
		if (method !== "POST") return undefined;
		const match = path.slice(prefix.length).match(/^\/([^/]+)$/);
		if (!match) return undefined;
		const resource = decodeURIComponent(match[1]);
		if (!governedRid(resource)) return resourceNotFound("Default:NotFound", { resource });
		const decision = await authorize(resource);
		if (!decision.allowed) return deniedResponse(decision);
		const user = currentUser();
		const token = await issueShortLivedToken(
			`resource ${resource}`,
			lifetimeSeconds,
			user.id,
			`resource:${resource}`,
		);
		return json({ token: token.accessToken });
	},
} satisfies Service;
