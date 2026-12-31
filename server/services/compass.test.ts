import { expect, test } from "bun:test";
import { resources } from "../lib/store";
import compass from "./compass";
import { compassExtras } from "./compass-extras";

const call = async (path: string, method = "GET", data?: unknown) => {
	const url = new URL(`http://localhost/compass/api${path}`);
	const ctx = {
		url,
		path: url.pathname,
		method,
		req: new Request(url, { method }),
		body: async () => data,
	};
	return (await compass.handle(ctx)) ?? (await compassExtras.handle(ctx));
};

test("folder creation updates the shared tree and rejects invalid writes", async () => {
	const parentId = "ri.compass.main.folder.datasets";
	const name = `test-${crypto.randomUUID()}`;
	const response = await call("/folders", "POST", { name, parentId });
	const folder = await response?.json();
	try {
		expect(folder.type).toBe("folder");
		expect(folder.alias).toBe("");
		expect(folder.urlVariables["compass:isProject"]).toBe("false");
		expect(folder.markings).toEqual([]);
		const children = await (
			await call(`/folders/${parentId}/children`)
		)?.json();
		expect(
			children.values.some(
				(child: { rid: string }) => child.rid === folder.rid,
			),
		).toBe(true);
		const pagedChildren = await (
			await call(
				`/folders/${parentId}/children?filter=folder&resourceTypeFilter=NORMAL_RESOURCE&decoration=longDescription&limit=1&pageToken=0`,
			)
		)?.json();
		expect(pagedChildren.values).toHaveLength(1);
		expect(pagedChildren.values[0].type).toBe("folder");
		expect(typeof pagedChildren.values[0].longDescription).toBe("string");
		const hiddenChildren = await (
			await call(
				`/folders/${parentId}/children?resourceTypeFilter=HIDDEN_RESOURCE`,
			)
		)?.json();
		expect(hiddenChildren.values).toEqual([]);
		expect((await call("/folders", "POST", { name, parentId }))?.status).toBe(
			409,
		);
		expect(
			(await call("/folders", "POST", { name, parentId: "missing" }))?.status,
		).toBe(400);
		expect(
			(
				await call(`/resources/${folder.rid}/description`, "POST", {
					description: "saved description",
				})
			)?.status,
		).toBe(204);
		expect(
			(await (await call(`/resources/${folder.rid}`))?.json())?.description,
		).toBe("saved description");
		expect(
			(await call(`/resources/${folder.rid}/description`, "POST", {}))?.status,
		).toBe(204);
		expect(
			(await (await call(`/resources/${folder.rid}`))?.json())?.description,
		).toBeNull();
		const location = await (
			await call(`/ui/resources/${folder.rid}/location`)
		)?.json();
		expect(location.path.at(-1).rid).toBe(folder.rid);
		const projects = await (
			await call("/batch/hierarchy/projects/decorated", "POST", [folder.rid])
		)?.json();
		expect(projects[folder.rid].project.resource.rid).toBe(
			"ri.compass.main.folder.proj-demo",
		);
		expect(projects[folder.rid].project.roleGrants).toHaveLength(1);
		expect(projects[folder.rid].project.operations).toContain(
			"compass:read-resource",
		);
	} finally {
		const index = resources.findIndex(
			(resource) => resource.rid === folder.rid,
		);
		if (index >= 0) resources.splice(index, 1);
	}
});

test("shares returns a list for the empty inbox", async () => {
	expect(await (await call("/shares"))?.json()).toEqual({ resources: [] });
});

test("resources without a parent answer with no content", async () => {
	const response = await call("/resources/ri.compass.main.folder.0/parent");
	expect(response?.status).toBe(204);
	expect(await response?.text()).toBe("");
	const legacyResponse = await call(
		"/resources/ri.compass.main.folder.root/parent",
	);
	expect(legacyResponse?.status).toBe(204);
	const root = await (
		await call("/resources/ri.compass.main.folder.0")
	)?.json();
	expect(root.rid).toBe("ri.compass.main.folder.0");
	const ancestors = await (
		await call("/resources/ri.compass.main.folder.proj-demo/ancestors")
	)?.json();
	expect(ancestors[0]?.rid).toBe("ri.compass.main.folder.0");
});

test("project previews batch-get answers projects by rid and skips other resources", async () => {
	const project = resources.find(
		(resource) => resource.type === "compass-project",
	);
	const folder = resources.find(
		(resource) => resource.type === "compass-folder",
	);
	const previews = await (
		await call("/projects/previews/batch-get", "POST", [
			project?.rid,
			folder?.rid,
			"ri.compass.main.folder.missing",
		])
	)?.json();
	expect(Object.keys(previews)).toEqual([project?.rid ?? ""]);
	expect(previews[project?.rid ?? ""].projectName).toBe(project?.name);
	expect(previews[project?.rid ?? ""].markings).toEqual([]);
});

test("project creation, collections, tags, roles, web links, and references work end-to-end", async () => {
	const projName = `proj-${crypto.randomUUID().slice(0, 8)}`;
	const createdProj = await (
		await call("/hierarchy/v2/projects-from-template", "POST", {
			templateRid: "ri.compass.main.project-template.blank",
			inputs: {
				variableValues: {
					name: { type: "string", string: projName },
					description: { type: "string", string: "created project" },
				},
			},
		})
	)?.json();
	const projectRid = createdProj.resource.rid;

	const linkRes = await call("/web-links", "POST", {
		parentId: projectRid,
		name: "Docs Link",
		address: "https://fossantir.local/docs",
	});
	const webLink = await linkRes?.json();

	const colRes = await call("/collections", "POST", {
		name: `col-${crypto.randomUUID().slice(0, 8)}`,
		shortDescription: "test collection",
	});
	const collectionRid = await colRes?.json();

	try {
		expect(projectRid).toStartWith("ri.compass.main.folder.");
		expect(webLink.rid).toStartWith("ri.compass.main.web-link.");
		expect(typeof collectionRid).toBe("string");

		expect(
			(
				await call(
					`/collections/resources/${encodeURIComponent(webLink.rid)}`,
					"PUT",
					{ collectionDiff: { [collectionRid]: "ADD" } },
				)
			)?.status,
		).toBe(200);

		const endorsed = await (await call("/collections/children"))?.json();
		const foundEndorsed = endorsed.values.find(
			(item: { rid: string }) => item.rid === webLink.rid,
		);
		expect(foundEndorsed?.collections?.[collectionRid]).toBe(0);

		const allCollections = await (await call("/collections"))?.json();
		expect(
			allCollections.values.some(
				(col: { rid: string }) => col.rid === collectionRid,
			),
		).toBe(true);

		const categories = await (await call("/categories"))?.json();
		expect(Array.isArray(categories.values)).toBe(true);
		expect(categories.values.length).toBeGreaterThan(0);

		const updatedCol = await (
			await call(`/collections/${encodeURIComponent(collectionRid)}`, "PUT", {
				longDescription: "# Collection docs",
				requiredCategories: [categories.values[0].category.rid],
				defaultGroupingCategory: {
					defaultGroupingCategory: categories.values[0].category.rid,
				},
			})
		)?.json();
		expect(updatedCol.securedProperties.longDescription).toBe(
			"# Collection docs",
		);
		expect(updatedCol.securedProperties.requiredCategories).toEqual([
			categories.values[0].category.rid,
		]);
		expect(updatedCol.securedProperties.defaultGroupingCategory).toBe(
			categories.values[0].category.rid,
		);

		expect(
			(
				await call(
					`/collections/${encodeURIComponent(collectionRid)}/resources/order`,
					"PUT",
					{ collectionChildRids: [webLink.rid] },
				)
			)?.status,
		).toBe(204);
		const batchCol = await (
			await call("/batch/collections", "POST", [collectionRid])
		)?.json();
		expect(batchCol[collectionRid].securedProperties.isOrdered).toBe(true);

		const roles = await (
			await call("/roles", "POST", { rids: [projectRid] })
		)?.json();
		expect(roles.resourceRolesResultMap[projectRid].grants[0].role).toBe(
			"compass:manage",
		);

		const sampleDataset = "ri.compass.main.folder.datasets";
		expect(
			(
				await call(
					`/projects/imports/${encodeURIComponent(projectRid)}/import`,
					"POST",
					{ requests: [{ resourceRid: sampleDataset }] },
				)
			)?.status,
		).toBe(204);

		const imports = await (
			await call(
				`/projects/imports/${encodeURIComponent(projectRid)}`,
				"POST",
				{
					importFilter: "FILE_SYSTEM",
				},
			)
		)?.json();
		expect(
			imports.values.some(
				(item: {
					importedFileSystemResource?: { resourceRid: string; name: string };
				}) =>
					item.importedFileSystemResource?.resourceRid === sampleDataset &&
					item.importedFileSystemResource?.name === "datasets",
			),
		).toBe(true);

		expect(
			(
				await call(
					`/projects/imports/${encodeURIComponent(projectRid)}/import`,
					"DELETE",
					{ resourceRids: [sampleDataset] },
				)
			)?.status,
		).toBe(204);

		const uploaders = await (await call("/registry/uploaders"))?.json();
		expect(Array.isArray(uploaders)).toBe(true);
		expect(uploaders.some((u: { type: string }) => u.type === "fallback")).toBe(
			true,
		);

		const nameChecks = await (
			await call(
				`/resources/${encodeURIComponent(projectRid)}/checkNames`,
				"POST",
				{ names: ["Docs Link", "Fresh Name"] },
			)
		)?.json();
		expect(nameChecks).toEqual({
			"Docs Link": false,
			"Fresh Name": true,
		});

		expect((await call("/favorites", "POST", [projectRid]))?.status).toBe(204);
		const favorites = await (
			await call("/favorites?decoration=longDescription")
		)?.json();
		expect(
			favorites.some(
				(item: { rid: string; favorite: boolean }) =>
					item.rid === projectRid && item.favorite === true,
			),
		).toBe(true);
		const timestamped = await (await call("/timestamped-favorites"))?.json();
		expect(
			timestamped.some((item: { rid: string }) => item.rid === projectRid),
		).toBe(true);
		expect((await call("/favorites", "DELETE", [projectRid]))?.status).toBe(
			204,
		);

		const branchesV1 = await (
			await call("/resources/batch/branches-by-name", "POST", {
				rids: [projectRid],
				names: ["master"],
			})
		)?.json();
		expect(branchesV1.branchesByName[0].rid).toBe(projectRid);
		expect(
			branchesV1.branchesByName[0].branchesByName.master[0].branch.name,
		).toBe("master");

		const createdBranch = await (
			await call(
				`/resources/${encodeURIComponent(projectRid)}/branch`,
				"POST",
				{ name: "feature" },
			)
		)?.json();
		expect(createdBranch.name).toBe("feature");
		expect(
			(
				await call(
					`/resources/${encodeURIComponent(projectRid)}/branch/${encodeURIComponent(createdBranch.rid)}`,
					"DELETE",
				)
			)?.status,
		).toBe(204);

		const rolesAll = await (
			await call("/hierarchy/v2/roles/all", "POST", [projectRid])
		)?.json();
		expect(rolesAll[projectRid][0].role).toBe("compass:manage");
		const effectiveGrants = await (
			await call("/hierarchy/v2/roles/effective/grants", "PUT", [projectRid])
		)?.json();
		expect(effectiveGrants.effectiveRoleGrants[projectRid][0].role).toBe(
			"compass:manage",
		);

		const trackedDeleted = await (
			await call("/trash/are-tracked-permanently-deleted-rids", "PUT", [
				projectRid,
			])
		)?.json();
		expect(trackedDeleted[projectRid]).toBe(false);
	} finally {
		await call(`/collections/${encodeURIComponent(collectionRid)}`, "DELETE");
		await call("/trash/delete?deleteOptions=DO_NOT_REQUIRE_TRASHED", "POST", { rids: [projectRid] });
	}
});

test("batch parents wraps the map in parentMap", async () => {
	const child = "ri.compass.main.folder.datasets";
	const response = await call("/batch/resources/parents", "POST", [child]);
	const body = await response?.json();
	expect(Object.keys(body)).toEqual(["parentMap"]);
	expect(body.parentMap[child]).toBeDefined();
});

test("hierarchy v2 batch namespaces returns decorated namespace entries without throwing", async () => {
	const rids = await (await call("/hierarchy/v2/all-namespace-rids"))?.json();
	expect(Array.isArray(rids)).toBe(true);
	expect(rids.length).toBeGreaterThan(0);

	const batch = await (
		await call("/hierarchy/v2/batch/namespaces", "PUT", rids)
	)?.json();
	expect(batch[rids[0]].resource.rid).toBe(rids[0]);
	expect(batch[rids[0]].owningOrganizations.length).toBeGreaterThan(0);
});

test("all-project navigation lists organization rids, group project members, and favorite projects", async () => {
	const orgRids = await (await call("/hierarchy/organization-rids"))?.json();
	expect(Array.isArray(orgRids)).toBe(true);
	expect(orgRids.length).toBeGreaterThan(0);

	const members = await (
		await call("/batch/groups/members", "POST", orgRids)
	)?.json();
	expect(members[orgRids[0]].projects).toContain(
		"ri.compass.main.folder.proj-demo",
	);

	const favRids = await (
		await call("/hierarchy/projects/favorites-rids")
	)?.json();
	expect(Array.isArray(favRids)).toBe(true);

	const projectsByRid = await (
		await call("/batch/projects-by-rids", "POST", members[orgRids[0]].projects)
	)?.json();
	expect(
		projectsByRid["ri.compass.main.folder.proj-demo"].resource.rid,
	).toBe("ri.compass.main.folder.proj-demo");
	expect(
		projectsByRid["ri.compass.main.folder.proj-demo"].isServiceProject,
	).toBe(false);
});


test("home folder metadata maps the home folder rid to its owner", async () => {
	const homeRid = "ri.compass.main.folder.home";
	const result = await (
		await call("/batch/folders/home/metadata", "POST", [homeRid, "ri.nope"])
	)?.json();
	expect(Object.keys(result)).toEqual([homeRid]);
	expect(typeof result[homeRid].userId).toBe("string");
	expect(typeof result[homeRid].username).toBe("string");
});
