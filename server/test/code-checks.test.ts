import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { conjureRequest } from "./helpers/conjure-request";

const call = (method: string, path: string, input?: unknown) =>
	conjureRequest(method, `/data-health/api${path}`, input);

test("code check definitions register, retrieve, filter and replace persisted versions", async () => {
	const versionId = crypto.randomUUID();
	const other = crypto.randomUUID();
	const definition = { versionId, checks: [{ name: "nonempty", expression: "count(*) > 0" }], repositoryRid: "repo-a" };
	const otherDefinition = { versionId: other, checks: [] };
	const registered = await conjureRequest("POST", "/data-health/api/code-checks", { definitions: [definition, otherDefinition] });
	expect(await registered.json()).toEqual({ definitions: { [versionId]: definition, [other]: otherDefinition } });
	expect(await (await call("GET", `/code-checks/${versionId}`)).json()).toEqual(definition);
	const batch = await (await call("POST", "/code-checks/batch/definitions", { versionIds: [versionId, "absent", other, versionId] })).json();
	expect(batch.definitions).toEqual({ [versionId]: definition, [other]: otherDefinition });
	const registrations = await (await call("POST", "/code-checks/batch/registrations", [versionId])).json();
	expect(registrations.registrations[versionId].repositoryRid).toBe("repo-a");
	const filtered = await call("POST", "/code-checks/batch/registrations", { versionIds: [other, "absent", other] });
	expect(filtered.status).toBe(200);
	expect(await filtered.json()).toEqual({ registrations: { [other]: otherDefinition } });
	expect(await (await call("POST", "/code-checks/batch/definitions", [])).json()).toEqual({ definitions: {} });
	await call("POST", "/code-checks", { ...definition, checks: [{ name: "positive" }] });
	expect((await (await call("GET", `/code-checks/${versionId}`)).json()).checks).toEqual([{ name: "positive" }]);
	expect((await kvGet<{ checks: unknown[] }>("code-checks", `definition:${versionId}`))?.checks).toEqual([{ name: "positive" }]);
	const replacedBatch = await call("POST", "/code-checks/batch/definitions", { versionIds: [versionId, other] });
	expect(replacedBatch.status).toBe(200);
	expect((await replacedBatch.json()).definitions).toEqual({
		[versionId]: { ...definition, checks: [{ name: "positive" }] },
		[other]: otherDefinition,
	});
	const replacedRegistration = await call("POST", "/code-checks/batch/registrations", [versionId]);
	expect(replacedRegistration.status).toBe(200);
	expect((await replacedRegistration.json()).registrations[versionId].checks).toEqual([{ name: "positive" }]);
	expect((await call("GET", "/code-checks/absent")).status).toBe(404);
	const unversioned = { checks: [{ name: "required_column" }] };
	const generated = await call("POST", "/code-checks", unversioned);
	expect(generated.status).toBe(200);
	const generatedDefinitions = (await generated.json()).definitions;
	const [generatedId] = Object.keys(generatedDefinitions);
	expect(generatedId).not.toBe(versionId);
	expect(await (await call("GET", `/code-checks/${generatedId}`)).json()).toEqual({ ...unversioned, versionId: generatedId });
	expect((await call("POST", "/code-checks", {})).status).toBe(400);
	expect((await call("POST", "/code-checks", { definitions: [] })).status).toBe(400);
});
