import { getKind, registerKind } from "./connectors";
import { kindOf, type SourceSpec } from "./saas-engine";
import * as core from "./saas-sources";
import { extraSources } from "./saas-sources-extra";
import { moreSources } from "./saas-sources-more";

export const sources: SourceSpec[] = [
	core.salesforce,
	core.hubspot,
	core.zendesk,
	core.jira,
	core.github,
	core.gitlab,
	core.slack,
	core.googleSheets,
	core.airtable,
	core.notion,
	core.stripe,
	core.shopify,
	core.servicenow,
	core.odata,
	core.sapOdata,
	core.graphql,
	core.sharepoint,
	core.onedrive,
	core.restTemplate,
	...moreSources,
	...extraSources,
];

export const sourceById = (id: string) => sources.find((s) => s.id === id);

export const registerSources = () => {
	for (const spec of sources) if (!getKind(spec.id)) registerKind(kindOf(spec));
};

export const sourceView = (spec: SourceSpec) => ({
	id: spec.id,
	name: spec.name,
	description: spec.description,
	category: spec.category,
	streams: spec.streams,
	authModes: spec.auth.modes,
	defaultAuth: spec.auth.default,
	webhook: spec.webhook ?? null,
	oauth: Boolean(spec.auth.authorizeUrl),
});
