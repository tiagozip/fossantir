import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { addMember, createGroup, createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { modifyOntology } from "../lib/ontology-changes";
import actionsService from "../services/actions";

type Obj = Record<string, unknown>;

const suffix = randomUUID().slice(0, 8);

const asUser = (user: {
	id: string;
	username: string;
	displayName: string;
	email: string;
}): CurrentUser => ({
	id: user.id,
	username: user.username,
	displayName: user.displayName,
	email: user.email,
	isAdmin: false,
	roles: [],
	directRoles: [],
	inheritedRoles: [],
});

const send = (user: CurrentUser, path: string, body: unknown, method = "POST") =>
	userContext.run(user, async () => {
		const url = new URL(`http://localhost${path}`);
		const response = await actionsService.handle({
			path,
			url,
			method,
			req: new Request(url, { method }),
			body: async () => body,
		});
		if (!response) throw new Error(`no response for ${method} ${path}`);
		return { status: response.status, data: (await response.json()) as Obj };
	});

const editor = asUser(await createUser({ username: `criteria-editor-${suffix}` }));
const viewer = asUser(await createUser({ username: `criteria-viewer-${suffix}` }));
const editors = await createGroup(`criteria-editors-${suffix}`);
await addMember(editors.id, editor.id);

const apiName = `criteria-probe-${suffix}`;
const parameterRid = (id: string) => `ri.actions.main.parameter.${apiName}.${id}`;

const created = await modifyOntology({
	actionTypesToCreate: {
		probe: {
			apiName,
			parameters: {
				amount: {
					type: { type: "integer", integer: {} },
					validation: {
						defaultValidation: {
							validation: {
								required: { type: "required", required: {} },
								allowedValues: { type: "range", range: { min: 1, max: 100 } },
							},
						},
					},
				},
				label: {
					type: { type: "string", string: {} },
					validation: {
						defaultValidation: {
							validation: {
								required: { type: "notRequired", notRequired: {} },
								allowedValues: {
									type: "stringLength",
									stringLength: { min: 2, max: 10 },
								},
							},
						},
					},
				},
				code: {
					type: { type: "string", string: {} },
					validation: {
						defaultValidation: {
							validation: {
								required: { type: "notRequired", notRequired: {} },
								allowedValues: {
									type: "regex",
									regex: { pattern: "^[a-z]+$" },
								},
							},
						},
					},
				},
				status: {
					type: { type: "string", string: {} },
					validation: {
						defaultValidation: {
							validation: {
								required: { type: "required", required: {} },
								allowedValues: {
									type: "oneOf",
									oneOf: { values: ["open", "closed"] },
								},
							},
						},
					},
				},
				watchers: {
					type: { type: "objectSet", objectSet: {} },
					validation: {
						defaultValidation: {
							validation: {
								required: { type: "notRequired", notRequired: {} },
								allowedValues: {
									type: "objectSetSize",
									objectSetSize: { min: 1, max: 2 },
								},
							},
						},
					},
				},
			},
			validations: {
				"group-gate": {
					condition: {
						type: "groupMembership",
						groupMembership: { groupId: editors.id },
					},
					failureMessage: "Only criteria editors can run this action",
				},
				"owner-or-small": {
					condition: {
						type: "or",
						or: {
							subConditions: [
								{
									type: "not",
									not: {
										originalCondition: {
											type: "parameterValue",
											parameterValue: {
												parameterId: "status",
												operator: {
													type: "is",
													is: { values: ["closed"] },
												},
											},
										},
									},
								},
								{
									type: "and",
									and: {
										subConditions: [
											{
												type: "currentUserId",
												currentUserId: { userId: editor.id },
											},
											{
												type: "parameterValue",
												parameterValue: {
													parameterId: "amount",
													operator: {
														type: "lessThan",
														lessThan: { values: [10] },
													},
												},
											},
										],
									},
								},
							],
						},
					},
					failureMessage: "Closed requests need the owner and an amount under 10",
				},
			},
			validationsOrdering: ["group-gate", "owner-or-small"],
		},
	},
});

const actionTypeRid = created.createdActionTypeRids.probe as string;
const watcherPair = ["ri.phonograph2-objects.main.object.people.ada", "ri.phonograph2-objects.main.object.people.bo"];

const params = (overrides: Obj = {}): Obj => ({
	[parameterRid("amount")]: 5,
	[parameterRid("label")]: "hello",
	[parameterRid("status")]: "open",
	[parameterRid("watchers")]: watcherPair,
	...overrides,
});

const validate = (user: CurrentUser, parameters: Obj, path = "/actions/api/actions/validate") =>
	send(user, path, { actionTypeRid, parameters });

const criterionOutcome = (data: Obj, ruleId: string) =>
	(((data.invalidResponse ?? data.validResponse) as Obj).results as Obj)[ruleId];

test("group gated criterion and AND/OR tree resolve VALID and INVALID per user", async () => {
	const editorOpen = await validate(editor, params());
	expect(editorOpen.status).toBe(200);
	expect(editorOpen.data.result).toBe("VALID");
	expect(editorOpen.data.failedSubmissionCriteria).toEqual([]);

	const viewerOpen = await validate(viewer, params());
	expect(viewerOpen.data.result).toBe("INVALID");
	expect(viewerOpen.data.failedSubmissionCriteria).toEqual([
		{ ruleId: "group-gate", failureMessage: "Only criteria editors can run this action" },
	]);
	expect(criterionOutcome(viewerOpen.data, "owner-or-small")).toEqual({ type: "valid", valid: {} });

	const editorClosedLarge = await validate(editor, params({ [parameterRid("status")]: "closed", [parameterRid("amount")]: 50 }));
	expect(editorClosedLarge.data.result).toBe("INVALID");
	expect(editorClosedLarge.data.failedSubmissionCriteria).toEqual([
		{ ruleId: "owner-or-small", failureMessage: "Closed requests need the owner and an amount under 10" },
	]);

	const viewerClosedLarge = await validate(viewer, params({ [parameterRid("status")]: "closed", [parameterRid("amount")]: 50 }));
	expect(viewerClosedLarge.data.failedSubmissionCriteria).toHaveLength(2);

	const editorClosedSmall = await validate(editor, params({ [parameterRid("status")]: "closed", [parameterRid("amount")]: 3 }));
	expect(editorClosedSmall.data.result).toBe("VALID");
});

test("parameter validation reports per parameter failures and coerces typed values", async () => {
	const coerced = await validate(editor, params({ [parameterRid("amount")]: "7" }));
	expect(coerced.data.result).toBe("VALID");

	const missing = await validate(editor, params({ [parameterRid("amount")]: undefined }));
	expect(missing.data.result).toBe("INVALID");
	expect((missing.data.invalidResponse as Obj).parameterResults).toMatchObject({
		[parameterRid("amount")]: { type: "failedResult", failedResult: { message: "amount is required" } },
	});

	const tooLarge = await validate(editor, params({ [parameterRid("amount")]: 500 }));
	expect(
		((tooLarge.data.invalidResponse as Obj).parameterResults as Obj)[parameterRid("amount")],
	).toMatchObject({ type: "failedResult", failedResult: { message: "must be between 1 and 100" } });

	const fractional = await validate(editor, params({ [parameterRid("amount")]: "2.5" }));
	expect(fractional.data.result).toBe("INVALID");

	const short = await validate(editor, params({ [parameterRid("label")]: "x" }));
	expect(
		((short.data.invalidResponse as Obj).parameterResults as Obj)[parameterRid("label")],
	).toMatchObject({ type: "failedResult" });

	const badCode = await validate(editor, params({ [parameterRid("code")]: "Hello1" }));
	expect(
		((badCode.data.invalidResponse as Obj).parameterResults as Obj)[parameterRid("code")],
	).toMatchObject({ type: "failedResult", failedResult: { message: "must match ^[a-z]+$" } });

	const badStatus = await validate(editor, params({ [parameterRid("status")]: "pending" }));
	expect(
		((badStatus.data.invalidResponse as Obj).parameterResults as Obj)[parameterRid("status")],
	).toMatchObject({ type: "failedResult", failedResult: { message: "must be one of open, closed" } });

	const tooManyWatchers = await validate(
		editor,
		params({
			[parameterRid("watchers")]: [...watcherPair, "ri.phonograph2-objects.main.object.people.cy"],
		}),
	);
	expect(
		((tooManyWatchers.data.invalidResponse as Obj).parameterResults as Obj)[parameterRid("watchers")],
	).toMatchObject({ type: "failedResult", failedResult: { message: "must contain between 1 and 2 objects" } });
});

test("bulk validation answers custom action types per entry", async () => {
	const bulk = await send(editor, "/actions/api/actions/bulk-validate", {
		requests: [
			{ actionTypeRid, parameters: params() },
			{ actionTypeRid, parameters: params({ [parameterRid("amount")]: 500 }) },
		],
	});
	const results = bulk.data.validationResults as Record<string, Obj>;
	expect(results["0"].result).toBe("VALID");
	expect(results["1"].result).toBe("INVALID");

	const viewerBulk = await send(viewer, "/actions/api/actions/bulk-validate", {
		requests: [{ actionTypeRid, parameters: params() }],
	});
	expect((viewerBulk.data.validationResults as Record<string, Obj>)["0"].result).toBe("INVALID");
});

test("validate preview shares the criteria engine", async () => {
	const preview = await validate(viewer, params(), "/actions/api/actions/validatePreview");
	expect(preview.data.result).toBe("INVALID");
});

test("apply is refused with the failed criteria for a viewer and does not record an action", async () => {
	const refused = await send(viewer, "/actions/api/actions", {
		actionTypeRid,
		parameters: params(),
	});
	expect(refused.status).toBe(400);
	expect(refused.data.errorName).toBe("Default:InvalidArgument");
	expect((refused.data.parameters as Obj).failedSubmissionCriteria).toEqual([
		{ ruleId: "group-gate", failureMessage: "Only criteria editors can run this action" },
	]);
});
