import { expect, test } from "bun:test";
import gateway from "../services/graphql-gateway";
import type { Service } from "../router";
import stemma from "../services/stemma";

const seed = "ri.stemma.main.repository.demo-transforms";

const query = async (text: string) => {
	const url = new URL("http://localhost/graphql-gateway/api/bulk");
	const response = await gateway.handle({
		req: new Request(url, { method: "POST" }),
		url,
		path: url.pathname,
		method: "POST",
		body: async () => ({ query: text }),
	});
	const event = (await response?.text())?.trim().replace(/^data:/, "");
	return JSON.parse(event ?? "{}").data;
};

const call = async (
	service: Service,
	path: string,
	method = "GET",
	data?: unknown,
) => {
	const url = new URL(`http://localhost${service.prefix}${path}`);
	const req = new Request(url, {
		method,
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	const response = await service.handle({
		req,
		url,
		path: decodeURIComponent(url.pathname),
		method,
		body: () => req.json().catch(() => ({})),
	});
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

test("refV2 resolves branches, tags, commits and unknown refs", async () => {
	const head = await (await call(stemma, `/repos/${seed}/head`)).json();
	const created = await (
		await call(stemma, `/repos/${seed}/refs`, "POST", {
			refName: "refs/heads/ref-v2",
			commitHash: head.commitHash,
		})
	).json();
	expect(created.refCreated).toBe(true);
	await call(stemma, `/repos/${seed}/refs`, "POST", {
		refName: "refs/tags/v-ref-v2",
		commitHash: head.commitHash,
		message: "tagged",
	});
	const data = await query(
		`query { stemmaRepository(rid: "${seed}") {
			branch: refV2(ref: "refs/heads/ref-v2") { __typename ... on GitBranch { name isDefaultBranch globalBranch { rid } commit { hash } } }
			tag: refV2(ref: "refs/tags/v-ref-v2") { __typename ... on GitTag { name commit { hash } } }
			commit: refV2(ref: "${head.commitHash}") { __typename ... on GitCommit { hash } }
			missing: refV2(ref: "refs/heads/nope") { __typename }
		} }`,
	);
	const repo = data.stemmaRepository;
	expect(repo.branch).toMatchObject({
		__typename: "GitBranch",
		name: "ref-v2",
		isDefaultBranch: false,
		commit: { hash: head.commitHash },
	});
	expect(repo.tag).toMatchObject({
		__typename: "GitTag",
		name: "v-ref-v2",
		commit: { hash: head.commitHash },
	});
	expect(repo.commit).toMatchObject({
		__typename: "GitCommit",
		hash: head.commitHash,
	});
	expect(repo.missing).toBeNull();
	expect(
		(
			await call(
				stemma,
				`/repos/${seed}/refs/${encodeURIComponent("refs/heads/ref-v2")}`,
				"DELETE",
			)
		).status,
	).toBe(204);
	await call(
		stemma,
		`/repos/${seed}/refs/${encodeURIComponent("refs/tags/v-ref-v2")}`,
		"DELETE",
	);
});
