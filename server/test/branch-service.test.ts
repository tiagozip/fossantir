import { expect, test } from "bun:test";
import { resources } from "../lib/store";
import branch from "../services/branch";

const call = async (path: string, method: string, payload?: unknown) => {
	const url = new URL(`http://localhost/branch-service/api${path}`);
	const response = await branch.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload ?? {},
	});
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return { status: response.status, data: await response.json() };
};

const dataset = resources.find((item) => item.type === "dataset");

test("branches are created, renamed, closed and reopened", async () => {
	const name = `feature-${crypto.randomUUID().slice(0, 8)}`;
	const created = await call("/branch/create-v2", "POST", {
		name,
		resourceRids: [dataset?.rid],
	});
	expect(created.status).toBe(200);
	const record = created.data.branchRecord;
	expect(record.name).toBe(name);
	expect(record.state).toBe("OPEN");

	const duplicate = await call("/branch/create", "POST", { name });
	expect(duplicate.status).toBe(409);
	expect((await call("/branch/create", "POST", { name: "" })).status).toBe(400);
	expect(
		(
			await call("/branch/create", "POST", {
				name: "x",
				resourceRids: ["nope"],
			})
		).status,
	).toBe(404);

	const loaded = await call(`/branch/load/${record.rid}`, "PUT");
	expect(loaded.data.branchRecord.displayName).toBe(name);

	const renamed = await call(`/branch/rename/${record.rid}`, "PUT", {
		name: `${name}-2`,
	});
	expect(renamed.data.branchRecord.name).toBe(`${name}-2`);

	const closed = await call(`/branch/close/${record.rid}`, "PUT");
	expect(closed.data.branchRecord.state).toBe("CLOSED");
	const reopened = await call(`/branch/open/${record.rid}`, "PUT");
	expect(reopened.data.branchRecord.state).toBe("OPEN");

	const listed = await call(
		`/resources/${encodeURIComponent(dataset?.rid ?? "")}/branches-by-name`,
		"POST",
		[`${name}-2`],
	);
	expect(listed.data.branchesByName[`${name}-2`][0].branch.rid).toBe(
		record.rid,
	);

	const defaultBranch = await call(
		`/branch/close/ri.branch-service.main.branch.${dataset?.rid.replaceAll(".", "-")}-master`,
		"PUT",
	);
	expect(defaultBranch.status).toBe(409);
});

test("resources, graph, markings and roles follow the branch", async () => {
	const parent = (
		await call("/branch/create", "POST", { name: `p-${crypto.randomUUID()}` })
	).data.branchRecord;
	const child = (
		await call("/branch/create", "POST", {
			name: `c-${crypto.randomUUID()}`,
			parentBranchRid: parent.rid,
		})
	).data.branchRecord;

	const graph = await call(`/branch/dependency-graph/${child.rid}`, "PUT");
	expect(graph.data.nodes.map((n: { rid: string }) => n.rid)).toEqual([
		child.rid,
		parent.rid,
	]);
	expect(graph.data.edges).toEqual([{ from: parent.rid, to: child.rid }]);

	await call("/branch/add-resources", "PUT", {
		branchRid: child.rid,
		resourceRids: [dataset?.rid],
	});
	const onBranch = await call(
		`/branch/branch-resources-v2/${child.rid}`,
		"PUT",
	);
	expect(onBranch.data.resources[0].resourceRid).toBe(dataset?.rid);
	await call("/branch/remove-resources", "PUT", {
		branchRid: child.rid,
		resourceRids: [dataset?.rid],
	});
	expect(
		(await call(`/branch/branch-resources/${child.rid}`, "PUT")).data
			.branchedResources,
	).toEqual([]);

	await call(`/branch/markings/${child.rid}`, "PUT", { markings: ["m1"] });
	expect(
		(await call(`/branch/markings/${child.rid}`, "GET")).data.markings,
	).toEqual(["m1"]);
	const grant = { role: "EDITOR", principal: { type: "USER", id: "u1" } };
	await call(`/branch/roles/${child.rid}`, "PUT", { roleGrants: [grant] });
	expect(
		(await call(`/branch/roles/${child.rid}`, "GET")).data.roleGrants,
	).toEqual([grant]);

	const search = await call("/branch/dropdown-search", "PUT", { query: "c-" });
	expect(
		search.data.branches.some((b: { rid: string }) => b.rid === child.rid),
	).toBe(true);
	const batch = await call("/branch/batch-get-branches", "PUT", {
		branchRids: [child.rid, "missing"],
	});
	expect(Object.keys(batch.data.branchRecords)).toEqual([child.rid]);
	expect((await call("/branch/load/missing", "PUT")).status).toBe(404);
});

test("proposals deploy once and keep a history", async () => {
	const branchRecord = (
		await call("/branch/create", "POST", { name: `d-${crypto.randomUUID()}` })
	).data.branchRecord;
	const created = await call("/branch/proposal/create-v2", "POST", {
		branchRid: branchRecord.rid,
		title: "ship it",
	});
	const proposal = created.data.proposal;
	expect(proposal.status).toBe("OPEN");

	const updated = await call(`/branch/proposal/update/${proposal.rid}`, "PUT", {
		description: "details",
	});
	expect(updated.data.proposal.description).toBe("details");

	const check = await call(
		`/branch/check-deployable-v3/branch/${branchRecord.rid}/proposal/${proposal.rid}`,
		"PUT",
	);
	expect(check.data.deployable).toBe(true);

	const deployed = await call(
		`/branch/deploy-proposal-v2/branch/${branchRecord.rid}/proposal/${proposal.rid}`,
		"POST",
	);
	expect(deployed.status).toBe(200);
	const loaded = await call(`/branch/proposal/load/${proposal.rid}`, "PUT");
	expect(loaded.data.proposal.status).toBe("DEPLOYED");

	const again = await call(
		`/branch/deploy-proposal/branch/${branchRecord.rid}/proposal/${proposal.rid}`,
		"POST",
	);
	expect(again.status).toBe(409);

	const history = await call("/branch/deployment-history", "PUT", {
		branchRid: branchRecord.rid,
	});
	expect(history.data.deployments).toHaveLength(1);
	const record = await call("/branch/deployment-record", "PUT", {
		deploymentRid: deployed.data.deploymentRid,
	});
	expect(record.data.deploymentRecord.proposalRid).toBe(proposal.rid);
	expect(
		(
			await call(
				`/branch/deployment-build/${record.data.deploymentRecord.buildRid}`,
				"GET",
			)
		).data,
	).toBe(true);

	const second = (
		await call("/branch/proposal/create", "POST", {
			branchRid: branchRecord.rid,
		})
	).data.proposal;
	await call(`/branch/proposal/close/${second.rid}`, "PUT");
	expect(
		(await call(`/branch/proposal/load/${second.rid}`, "PUT")).data.proposal
			.status,
	).toBe("CLOSED");
});
