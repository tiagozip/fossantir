const PREFIX = "/workspace/data-integration";
const APPS = new Set(["job-tracker", "builder", "code", "dataset"]);
const DIRECT_ROUTES: Record<string, string> = {
	"/dataset/preview/": "/dataset/preview/",
};

export const legacyDataIntegrationRedirect = (path: string) => {
	if (!path.startsWith(`${PREFIX}/`)) return undefined;
	const rest = path.slice(PREFIX.length);
	for (const [from, to] of Object.entries(DIRECT_ROUTES))
		if (rest.startsWith(from)) return `/workspace${to}${rest.slice(from.length)}`;
	const app = rest.split("/")[1];
	if (!APPS.has(app)) return undefined;
	return `/workspace${rest}`;
};

export const cdmPublishRequestRedirect = (path: string) => {
	const match = path.match(/^\/workspace\/cdm-app\/publish-requests\/([^/]+)\/?$/);
	if (!match) return undefined;
	return `/workspace/approvals-app/task/${match[1]}`;
};
