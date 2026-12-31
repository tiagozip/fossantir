import { beforeAll, expect, test } from "bun:test";
import { kvGet, kvSet } from "../db";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const request = async (payload: unknown) => {
	const url = new URL("http://localhost/build2/api/settings/info");
	const req = new Request(url, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(payload),
	});
	return dispatch(req, url, url.pathname);
};

const read = async (attributes: string[]) => {
	const response = await request({ attributes });
	expect(response?.status).toBe(200);
	return response?.json();
};

test("build settings return only requested attributes from persisted configuration", async () => {
	const original = await kvGet("build2", "settings");
	try {
		await kvSet("build2", "settings", {});
		expect(await read(["MAX_JOB_ATTEMPS", "JOB_CHECK_FREQUENCY"])).toEqual({ maxRunJobAttempts: 1, jobCheckFrequency: 1000 });
		expect(await read(["UNKNOWN_ATTRIBUTE"])).toEqual({});
		await kvSet("build2", "settings", { maxRunJobAttempts: 3, jobCheckFrequency: 250 });
		expect(await read(["MAX_JOB_ATTEMPS"])).toEqual({ maxRunJobAttempts: 3 });
		expect(await read(["JOB_CHECK_FREQUENCY"])).toEqual({ jobCheckFrequency: 250 });
		await kvSet("build2", "settings", { maxRunJobAttempts: 5, jobCheckFrequency: 500 });
		expect(await read(["MAX_JOB_ATTEMPS", "JOB_CHECK_FREQUENCY"])).toEqual({ maxRunJobAttempts: 5, jobCheckFrequency: 500 });
		expect(await read([])).toEqual({});
		expect((await request({}))?.status).toBe(400);
	} finally {
		await kvSet("build2", "settings", original ?? {});
	}
});
