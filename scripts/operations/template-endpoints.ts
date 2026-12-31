export const templateEndpoints = (operation: string, method: string, path: string) => {
	if (path.startsWith("/batch/templates") || path.startsWith("/templates/namespace/")) return ["compassApi"];
	if (path.startsWith("/templates/compile") || path.startsWith("/templates/definition") || path === "/templates/createAndRegister" || path.startsWith("/templates/delete/") || path.includes("/versions/{templateVersion}")) return ["codexHubApi"];
	if (path === "/templates" && method === "POST" && operation === "createTemplate") return ["codexHubApi", "compassApi"];
	if (path === "/templates/{templateRid}" && (method === "DELETE" || operation === "updateTemplate")) return ["compassApi"];
	return ["vectorApi"];
};
