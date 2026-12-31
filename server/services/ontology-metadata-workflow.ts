import { migrate, pg } from "../db";
import { json, type Service } from "../router";

const prefix = "/ontology-metadata/api/workflow/ontology/load";
const service: Service = {
	name: "ontology-metadata-workflow", prefix,
	handle: async ({ path, method, body }) => {
		const match = path.slice(prefix.length).match(/^\/([^/]+)\/([^/]+)\/loadAllWorkflowsFromOntology$/);
		if (!match || method !== "POST") return;
		const [ontology, version] = match.slice(1).map(decodeURIComponent);
		const request = await body();
		const size = Math.min(100, Math.max(1, Number(request?.pageSize ?? 100)));
		if (!Number.isInteger(size) || (request?.pageToken != null && typeof request.pageToken !== "string")) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
		await migrate();
		const rows = await pg`select rid, workflow->>'displayName' as name from taurus_workflows where coalesce(workflow->>'ontologyRid', 'ri.ontology.main.ontology.fossantir') = ${ontology} and (workflow->>'ontologyVersion' is null or workflow->>'ontologyVersion' = ${version}) and rid > ${request?.pageToken ?? ""} order by rid limit ${size + 1}`;
		const page = rows.slice(0, size);
		return json({ workflows: Object.fromEntries(page.map(row => [row.rid, { rid: row.rid, displayName: row.name, workflowArchetypeReference: { workflowArchetypeId: "taurusWorkflowArchetype" } }])), nextPageToken: rows.length > size ? page.at(-1)?.rid : null });
	},
};
export default service;
