import { beforeAll, expect, test } from "bun:test";
import { type CurrentUser, userContext } from "../lib/current-user";
import {
	registerFunctionProcess,
	setFunctionProcessDelay,
} from "../services/orchestrator";
import { requestAs, twoTenants } from "./helpers/two-tenants";

const api = "/orchestrator/api/execution";
let owner: CurrentUser;
let outsider: CurrentUser;

beforeAll(async () => {
	({ owner, outsider } = await twoTenants());
	setFunctionProcessDelay(0);
});

const start = () => {
	const id = `ri.function-executor.main.execution.${crypto.randomUUID()}`;
	userContext.run(owner, () =>
		registerFunctionProcess(id, {
			settle: async () => ({ outcome: "completed", data: 7 }),
			cancel: () => {},
		}),
	);
	return id;
};

test("reads ahead of the process report behind with the current key", async () => {
	const { body: created } = await requestAs(owner, "POST", `${api}/execute`, {});
	const id = created.processExecutionId;
	for (const path of ["state", "events"]) {
		const read = (user: CurrentUser) =>
			requestAs(user, "PUT", `${api}/${path}`, {
				processExecutionId: id,
				consistencyKey: { processExecutionId: id, sequenceNumber: 99 },
				limit: 10,
			});
		const { status, body } = await read(owner);
		expect(status).toBe(200);
		expect(body).toEqual({
			type: "behind",
			behind: {
				consistencyKey: { processExecutionId: id, sequenceNumber: 1 },
			},
		});
		expect((await read(outsider)).status).toBe(404);
	}
});

test("cancelling a finished process leaves its outcome alone", async () => {
	const id = start();
	const state = async () =>
		(
			await requestAs(owner, "PUT", `${api}/state`, { processExecutionId: id })
		).body.upToDate;
	const finished = await state();
	expect(finished.state.phase.type).toBe("completed");
	expect((await requestAs(outsider, "PUT", `${api}/${id}/cancel`)).status).toBe(404);
	expect((await requestAs(owner, "PUT", `${api}/${id}/cancel`)).status).toBe(200);
	expect(await state()).toEqual(finished);
	const result = await requestAs(owner, "PUT", `${api}/result`, {
		processExecutionId: id,
	});
	expect(result.body.upToDate.result).toBe(7);
});
