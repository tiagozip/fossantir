import { getProvider, listGroups, updateProvider } from "../lib/accounts";
import { json, type Service } from "../router";

const prefix = "/control-panel/api/multipass-group-aum-rules";
const PROVIDER_PREFIX = "ri.multipass..authentication-provider.";
const ruleRidOf = (providerRid: string, claim: string) =>
	`${providerRid}.group-rule.${encodeURIComponent(claim)}`;

const notFound = (parameters: Record<string, string>) =>
	json(
		{ errorCode: "NOT_FOUND", errorName: "Default:NotFound", parameters },
		404,
	);

const svc: Service = {
	name: "multipass-aum-rules",
	prefix,
	handle: async ({ path, method }) => {
		const match = path
			.slice(prefix.length)
			.match(/^\/providers\/([^/]+)(?:\/rules\/([^/]+))?$/);
		if (!match) return undefined;
		const providerRid = decodeURIComponent(match[1]);
		const provider = providerRid.startsWith(PROVIDER_PREFIX)
			? await getProvider(providerRid.slice(PROVIDER_PREFIX.length))
			: undefined;
		if (!provider) return notFound({ providerRid });
		const mapping = provider.config.groupMapping ?? {};
		if (method === "GET" && !match[2]) {
			const groups = await listGroups();
			const storedRules = Object.entries(mapping).map(([claim, groupId]) => [ruleRidOf(providerRid, claim), {
				groupId,
				groupName: groups.find((group) => group.id === groupId)?.name ?? groupId,
				rule: JSON.stringify({ type: "claimValue", claimValue: { claim: provider.config.groupsClaim ?? "groups", value: claim } }),
			}]);
			return json({ storedRules: Object.fromEntries(storedRules) });
		}
		if (method !== "DELETE" || !match[2]) return undefined;
		const ruleRid = decodeURIComponent(match[2]);
		const claim = Object.keys(mapping).find(
			(key) => ruleRidOf(providerRid, key) === ruleRid,
		);
		if (claim === undefined) return notFound({ ruleRid });
		const groupMapping = { ...mapping };
		delete groupMapping[claim];
		await updateProvider(provider.id, {
			config: { ...provider.config, groupMapping },
		});
		return new Response(null, { status: 204 });
	},
};

export default svc;
