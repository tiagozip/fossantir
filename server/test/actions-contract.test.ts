import { beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, fallbackUser, userContext } from "../lib/current-user";
import { modifyOntology } from "../lib/ontology-changes";
import { branches, files, resources, schemas, transactions } from "../lib/store";
import { dispatch, loadServices } from "../router";

type Json = Record<string, any>;

const suffix = crypto.randomUUID().slice(0, 8);
const id = `ac${suffix}`;
const datasetRid = `ri.foundry.main.dataset.${id}`;
const project = `ri.compass.main.folder.${id}`;
const admin: CurrentUser = { ...fallbackUser, isAdmin: true };
const base = "/actions/api/actions";
let owner: CurrentUser;
let stranger: CurrentUser;
let actionTypeRid = "";

const send = (user: CurrentUser, method: string, path: string, data?: unknown) =>
	userContext.run(user, async () => {
		const url = new URL(`http://localhost${base}${path}`);
		const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: data === undefined ? undefined : JSON.stringify(data) });
		const response = (await dispatch(req, url, url.pathname)) ?? new Response("{}", { status: 599 });
		return { status: response.status, data: (await response.json()) as Json };
	});

const enforced = async <T>(run: () => Promise<T>) => {
	const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	try {
		return await run();
	} finally {
		if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
		else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
	}
};

const content = () => files.filter((file) => file.datasetRid === datasetRid).map((file) => file.content).join("");
const parameter = (name: string) => `ri.actions.main.parameter.relabel-${id}.${name}`;
const row = (label: string, pk = "1") => ({ requestId: `row-${label}`, request: { actionTypeRid, parameters: { [parameter("target")]: `ri.phonograph2-objects.main.object.${id}.${pk}`, [parameter("label")]: label } } });

const relabel = async (label: string) => {
	const { status, data } = await send(owner, "POST", "", { actionTypeRid: `ri.actions.main.action-type.modify-${id}`, parameters: { objectRid: `ri.phonograph2-objects.main.object.${id}.1`, id: "1", label } });
	expect({ status, data: status === 200 ? null : data }).toEqual({ status: 200, data: null });
	return data.actionRid ?? data.outcome?.success?.actionRid;
};

beforeAll(async () => {
	await loadServices();
	const user = async (name: string): Promise<CurrentUser> => {
		const created = await createUser({ username: `${name}-${suffix}`, isAdmin: false });
		return { id: created.id, username: created.username, displayName: created.username, email: "", isAdmin: false };
	};
	owner = await user("ac-owner");
	stranger = await user("ac-stranger");
	const now = new Date().toISOString();
	const stamps = { createdBy: owner.id, createdAt: now, updatedAt: now };
	resources.push({ rid: project, name: project, type: "compass-project", parent: "ri.compass.main.folder.0", ...stamps });
	resources.push({ rid: datasetRid, name: id, type: "dataset", parent: project, ...stamps });
	state.roleGrants[project] = [{ role: "compass:manage", principal: { type: "USER", id: owner.id } }];
	const transactionRid = `ri.foundry-catalog.main.transaction.${id}`;
	branches.push({ id: "master", rid: `ri.foundry-catalog.main.branch.${id}`, datasetRid, parentBranchId: null, createdAt: now });
	transactions.push({ rid: transactionRid, datasetRid, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: now, closedAt: now });
	const csv = "id,label\n1,first\n2,second\n";
	files.push({ path: "part-0.csv", datasetRid, transactionRid, sizeBytes: csv.length, content: csv });
	schemas.push({ datasetRid, branchId: "master", fields: [{ name: "id", type: "STRING", nullable: false }, { name: "label", type: "STRING", nullable: true }] });
	const created = await userContext.run(admin, () => modifyOntology({
		actionTypesToCreate: {
			relabel: {
				apiName: `relabel-${id}`,
				parameters: {
					target: { type: { type: "objectReference", objectReference: { objectTypeId: id } } },
					label: { type: { type: "string", string: {} } },
				},
				logic: { rules: [{ type: "modifyObjectRule", modifyObjectRule: { objectTypeId: id, objectToModify: "target", propertyValues: { label: { parameterId: "label" } } } }] },
				validations: {
					allowed: {
						condition: { type: "not", not: { originalCondition: { type: "parameterValue", parameterValue: { parameterId: "label", operator: { type: "is", is: { values: ["forbidden"] } } } } } },
						failureMessage: "That label is not allowed",
					},
				},
				validationsOrdering: ["allowed"],
			},
		},
	}));
	actionTypeRid = (created as Json).createdActionTypeRids.relabel;
});

test("edits name the applier and describe each edited object to those who can read it", async () => {
	await enforced(async () => {
		const actionRid = await relabel("edited");
		const edits = await send(admin, "GET", `/edits/${actionRid}`);
		expect(edits.data.attribution.user).toBe(owner.id);
		const v2 = await send(owner, "POST", "/edits-v2", { actionTypeRids: [actionRid] });
		expect(v2.data.editedObjectsAndLinks[actionRid].editsData.edits.edits).toMatchObject([
			{ type: "objectEdit", objectEdit: { objectRid: edits.data.edits[0].objectRid, objectEditType: { type: "modifyObject", modifyObject: {} } } },
		]);
		expect((await send(stranger, "POST", "/edits-v2", { actionTypeRids: [actionRid] })).status).toBe(404);
		expect((await send(owner, "GET", `/getApplyStatus/${actionRid}`)).data.status.type).toBe("actionSubmitted");
		expect((await send(stranger, "GET", `/getApplyStatus/${actionRid}`)).data.status.type).toBe("actionNotFound");
	});
});

test("validate preview evaluates the unsaved definition", async () => {
	const actionType = {
		metadata: { rid: actionTypeRid, parameters: { label: { id: "label", rid: "label", type: { type: "string", string: {} } } } },
		actionTypeLogic: { validation: { parameterValidations: { label: { defaultValidation: { validation: { required: { type: "required", required: {} }, allowedValues: { type: "stringLength", stringLength: { min: 5, max: 9 } } } } } } } },
	};
	const preview = (label: string) => send(owner, "POST", "/validatePreview", { actionTypeRid, actionType, parameters: { label } });
	expect((await preview("abc")).data.result).toBe("INVALID");
	expect((await preview("abcdef")).data.result).toBe("VALID");
});

test("table edits enforce submission criteria", async () => {
	const start = content();
	for (const path of ["/apply/table-edit", "/apply/table-edit-v2"]) {
		const refused = await send(owner, "POST", path, { actions: [row("kept"), row("forbidden")] });
		expect(refused.status).toBe(400);
		expect(refused.data.parameters.failedSubmissionCriteria).toEqual([{ ruleId: "allowed", failureMessage: "That label is not allowed" }]);
		expect(content()).toBe(start);
	}
	const mode = "submitValidEntriesInOrderUntilFirstFailure";
	const ordered = await send(owner, "POST", "/apply/table-edit-v2", { submissionMode: { type: mode, [mode]: {} }, actions: [row("ordered"), row("forbidden"), row("later")] });
	expect(ordered.status).toBe(200);
	const { responses } = ordered.data.responses;
	expect(Object.fromEntries(Object.entries(responses).map(([key, value]) => [key, (value as Json).type]))).toEqual({ "row-ordered": "success", "row-forbidden": "failure", "row-later": "unattempted" });
	expect(content()).toContain("ordered");
	expect(content()).not.toContain("later");
});
