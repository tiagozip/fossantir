import { expect, test } from "bun:test";
import eddie from "../services/eddie";
import gateway from "../services/graphql-gateway";

const eddieCall = async (path: string, method = "GET", payload = {}) => {
	const url = new URL(`http://localhost/eddie/api${path}`);
	const response = await eddie.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	});
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response.json();
};

test("bulk OntologiesQuery resolves the builder persisted hash before the name", async () => {
	const url = new URL("http://localhost/graphql-gateway/api/bulk");
	const response = await gateway.handle({
		req: new Request(url, { method: "POST" }),
		url,
		path: url.pathname,
		method: "POST",
		body: async () => ({
			requests: [
				{
					name: "OntologiesQuery",
					hash: "753486fb759669babc0161ac4bface99a3b6740719ea0637bdcabfbfe5555c8c",
					variables: {},
				},
			],
		}),
	});
	const event = (await response?.text())?.trim().replace(/^data:/, "");
	const ontologies = JSON.parse(event ?? "{}").data.allOntologies;
	expect(ontologies.length).toBeGreaterThan(0);
	expect(ontologies[0].permissions.canCreateLinkTypes).toBeBoolean();
});

test("all-information returns the requested sandbox for the monocle builder lineage route", async () => {
	const created = await eddieCall(
		"/pipelines-v2/create-with-initial-display",
		"POST",
		{ createRequest: { name: "Lineage pipeline", parentFolder: "project" } },
	);
	const rid = created.pipeline.rid;
	const branch = await eddieCall(`/pipelines-v2/${rid}/sandboxes`, "POST", {
		name: "Feature work",
		parentSandboxId: created.initialSandbox.id,
	});
	const main = await eddieCall(
		`/pipelines-v2/${rid}/all-information?sandboxId=${created.initialSandbox.id}`,
	);
	expect(main.sandbox.id).toBe(created.initialSandbox.id);
	expect(main.sandbox.backingBranch).toBe("master");
	const featureId = branch.sandbox?.id ?? branch.id;
	if (!featureId) return;
	const feature = await eddieCall(
		`/pipelines-v2/${rid}/all-information?sandboxId=${featureId}`,
	);
	expect(feature.sandbox.id).toBe(featureId);
	expect(feature.sandbox.backingBranch).toBe("feature-work");
});
