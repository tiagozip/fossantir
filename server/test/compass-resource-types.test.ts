import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "bun:test";
import { pg } from "../db";
import { byRid, flush } from "../lib/store";
import { legacyDataIntegrationRedirect } from "../lib/legacy-route";
import compass from "../services/compass";
import { resolveQuery } from "../services/graphql-gateway";
import machinery from "../services/machinery";
import mio from "../services/mio";
import opus from "../services/opus-server";
import solutionDesign from "../services/solution-design";
import vector from "../services/vector";
import vertex from "../services/vertex";

const projectRid = "ri.compass.main.folder.proj-demo";

const call = async (
	service: { handle: (ctx: never) => Promise<Response | undefined> },
	path: string,
	method: string,
	value: unknown = {},
) => {
	const url = new URL(`http://localhost${path}`);
	const response = await service.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => value,
	} as never);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

const children = async () => {
	const response = await call(
		compass,
		`/compass/api/folders/${projectRid}/children`,
		"GET",
	);
	const data = (await response.json()) as {
		values: { rid: string; type: string; name: string }[];
	};
	return data.values;
};

test("media sets are added to the compass tree and survive a flush", async () => {
	const response = await call(mio, "/mio/api/media-set", "POST", {
		name: "tree media set",
		mediaSchema: { type: "imagery", imagery: { format: { type: "png", png: {} } } },
		parentRid: projectRid,
	});
	const { mediaSetRid } = await response.json();
	expect(byRid(mediaSetRid)?.type).toBe("media-set");
	expect(byRid(mediaSetRid)?.parent).toBe(projectRid);
	expect(
		(await children()).find((item) => item.rid === mediaSetRid)?.name,
	).toBe("tree media set");
	await flush();
	const [row] = await pg`select type, parent from resources where rid = ${mediaSetRid}`;
	expect(row).toEqual({ type: "media-set", parent: projectRid });
	const [stored] = await pg`select key from kv where namespace = 'mio' and key = ${mediaSetRid}`;
	expect(stored.key).toBe(mediaSetRid);
	const query = `query($rid: RID!, $branch: String!) {
		resourceMetadata(rid: $rid) {
			openUrl
			resource {
				__typename
				... on MediaSet {
					defaultBranchName
					schema { __typename imageFormat }
					branch(name: $branch) {
						rid
						mediaView { visiblePathsCount mediaItemPage(pageSize: 10) { values { rid } nextPageToken itemsCounted } }
					}
				}
			}
		}
	}`;
	const data = resolveQuery(query, { rid: mediaSetRid, branch: "master" }) as {
		resourceMetadata: {
			openUrl: string;
			resource: {
				__typename: string;
				defaultBranchName: string;
				schema: { __typename: string };
				branch: { mediaView: { visiblePathsCount: number; mediaItemPage: { itemsCounted: number } } };
			};
		};
	};
	expect(data.resourceMetadata.openUrl).toBe(
		`/workspace/dataset/preview/${mediaSetRid}/master`,
	);
	expect(data.resourceMetadata.resource.__typename).toBe("MediaSet");
	expect(data.resourceMetadata.resource.defaultBranchName).toBe("master");
	expect(data.resourceMetadata.resource.schema.__typename).toBe(
		"MediaSetSchema_Image",
	);
	expect(data.resourceMetadata.resource.branch.mediaView.visiblePathsCount).toBe(0);
	expect(
		data.resourceMetadata.resource.branch.mediaView.mediaItemPage.itemsCounted,
	).toBe(0);
	expect(
		legacyDataIntegrationRedirect(
			`/workspace/data-integration/dataset/preview/${mediaSetRid}/master`,
		),
	).toBe(`/workspace/dataset/preview/${mediaSetRid}/master`);
});

test("map templates are added to the tree and renames follow updates", async () => {
	const created = await call(opus, "/opus-server/api/map-template-v2", "POST", {
		name: "tree template",
		parentFolderRid: projectRid,
		mapTemplate: { layers: [] },
	});
	const { mapTemplateRid } = await created.json();
	expect(byRid(mapTemplateRid)?.type).toBe("opus-map-template");
	const updated = await call(
		opus,
		`/opus-server/api/map-template-v2/${mapTemplateRid}`,
		"PUT",
		{ name: "renamed template" },
	);
	expect(updated.status).toBe(204);
	expect(byRid(mapTemplateRid)?.name).toBe("renamed template");
	expect(
		(await children()).filter((item) => item.rid === mapTemplateRid),
	).toHaveLength(1);
});

test("vector workbooks are added to the tree and persisted", async () => {
	const created = await call(vector, "/vector/api/workbooks", "POST", {
		name: "tree workbook",
		parentFolderRid: projectRid,
	});
	const { workbook } = await created.json();
	expect(byRid(workbook.rid)?.type).toBe("vector-workbook");
	expect(
		(await children()).find((item) => item.rid === workbook.rid)?.type,
	).toBe("vector-workbook");
	await call(
		vector,
		`/vector/api/workbooks/${workbook.rid}/branches`,
		"POST",
		{ name: "feature" },
	);
	const [stored] = await pg`select value from kv where namespace = 'vector-workbook' and key = ${workbook.rid}`;
	expect(stored.value.branches.map(([name]: [string]) => name)).toEqual([
		"master",
		"feature",
	]);
});

test("solution design diagrams are added to the tree and renamed by updates", async () => {
	const metadata = (name: string) => ({
		name,
		description: "",
		tags: [],
		diagramSettings: null,
		nodes: [],
		edges: [],
	});
	const created = await call(
		solutionDesign,
		"/solution-design/api/diagram/create",
		"POST",
		{ compassParentRid: projectRid, diagramMetadata: metadata("tree diagram") },
	);
	const { createdDiagramRid } = await created.json();
	expect(byRid(createdDiagramRid)?.type).toBe("solution-design-diagram");
	expect(byRid(createdDiagramRid)?.name).toBe("tree diagram");
	await call(solutionDesign, "/solution-design/api/diagram/update", "POST", {
		diagram: {
			rid: createdDiagramRid,
			diagramMetadata: metadata("renamed diagram"),
		},
	});
	expect(byRid(createdDiagramRid)?.name).toBe("renamed diagram");
	expect(
		(await children()).find((item) => item.rid === createdDiagramRid)?.type,
	).toBe("solution-design-diagram");
});

test("vertex graphs and machinery processes are added to the tree", async () => {
	const createdGraph = await call(
		vertex,
		"/opus-server/api/graph/v2/graph",
		"POST",
		{
			name: `tree graph ${crypto.randomUUID().slice(0, 8)}`,
			parentFolderRid: projectRid,
			graphState: {},
			subGraphs: {},
		},
	);
	const { graphRid } = await createdGraph.json();
	expect(byRid(graphRid)?.type).toBe("vertex-graph");
	expect((await children()).find((item) => item.rid === graphRid)?.type).toBe(
		"vertex-graph",
	);

	const createdProcess = await call(
		machinery,
		"/machinery/api/v2/process/create",
		"POST",
		{
			name: `tree process ${crypto.randomUUID().slice(0, 8)}`,
			folderRid: projectRid,
			definition: { type: "v2", v2: { nodes: [], edges: [] } },
		},
	);
	const { rid: processRid } = await createdProcess.json();
	expect(byRid(processRid)?.type).toBe("machinery-process");
	expect(
		(await children()).find((item) => item.rid === processRid)?.type,
	).toBe("machinery-process");
});

const pageEnvData = (html: string) => {
	const match = html.match(
		/<meta name="x-workspace-page-environment-data" content="([^"]+)"/,
	);
	if (!match) throw new Error("missing x-workspace-page-environment-data");
	return JSON.parse(
		match[1]
			.replaceAll("&quot;", '"')
			.replaceAll("&#39;", "'")
			.replaceAll("&lt;", "<")
			.replaceAll("&gt;", ">")
			.replaceAll("&amp;", "&"),
	) as { disabledApplicationRoutes: string[] };
};

test("compass shell enables /vector and vector shell bundles exist", () => {
	const shellsDir = join(import.meta.dir, "..", "shells");
	const bundlesDir = join(import.meta.dir, "..", "..", "bundles", "frontend");
	const compassHtml = readFileSync(join(shellsDir, "compass.html"), "utf8");
	expect(pageEnvData(compassHtml).disabledApplicationRoutes).not.toContain(
		"/vector",
	);

	const vectorHtml = readFileSync(join(shellsDir, "vector.html"), "utf8");
	expect(vectorHtml).toContain('<base href="/workspace/vector/">');
	expect(vectorHtml).toContain(
		'<meta name="x-workspace-current-application-name" content="vector" />',
	);
	expect(pageEnvData(vectorHtml).disabledApplicationRoutes).not.toContain(
		"/vector",
	);

	const assets = [
		...vectorHtml.matchAll(
			/\/assets\/content-addressable-storage\/frontend\/([0-9a-f]+\.(?:js|css))/g,
		),
	].map((match) => match[1]);
	expect(assets.length).toBeGreaterThan(0);
	for (const asset of assets)
		expect(existsSync(join(bundlesDir, asset))).toBe(true);
});
