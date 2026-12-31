import { afterAll, beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { setUserFacts } from "../lib/rlp-eval";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
let attacker: CurrentUser;
let victim: CurrentUser;

const as = (u: { id: string; username: string }): CurrentUser => ({ id: u.id, username: u.username, displayName: u.username, email: "", isAdmin: false });

const call = async (user: CurrentUser, path: string, data: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) });
	return userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response(null, { status: 404 }));
};

const group = (marking: string) => ({
	id: { idInRequest: "probe", type: "idInRequest" },
	properties: ["id"],
	security: { type: "mandatoryOnly", mandatoryOnly: { policy: { markings: [marking], assumedMarkings: [] } } },
});

const outcomeOf = async (user: CurrentUser, body: Record<string, unknown>) => {
	const response = await call(user, "/ontology-metadata/api/psg-evaluation/eval", body);
	expect(response.status).toBe(200);
	const data = await response.json();
	return data.results[0].psgEvaluationResults[0].evaluationResult.type as string;
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	attacker = as(await createUser({ username: `psg-attacker-${suffix}`, isAdmin: false }));
	victim = as(await createUser({ username: `psg-victim-${suffix}`, isAdmin: false }));
	setUserFacts(victim.id, { markings: [`m-secret-${suffix}`] });
	setUserFacts(attacker.id, { markings: [] });
	await loadServices();
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

test("psg evaluation cannot be run as another user to probe their markings", async () => {
	const instances = [{ id: "object-1", propertyValues: {} }];
	const spoofed = await call(attacker, "/ontology-metadata/api/psg-evaluation/eval", { userId: victim.id, objectInstances: instances, psgConfiguration: [group(`m-secret-${suffix}`)] });
	expect(spoofed.status).toBe(403);
	const spoofedV2 = await call(attacker, "/ai-fde/api/psg-evaluation/evalV2", { userId: victim.id, objectInstances: instances, psgConfiguration: [group(`m-secret-${suffix}`)] });
	expect(spoofedV2.status).toBe(403);
	const own = await outcomeOf(attacker, { objectInstances: instances, psgConfiguration: [group(`m-secret-${suffix}`)] });
	expect(own).toBe("failure");
	const victimsOwn = await outcomeOf(victim, { objectInstances: instances, psgConfiguration: [group(`m-secret-${suffix}`)] });
	expect(victimsOwn).toBe("success");
});

test("a marking administrator may evaluate on behalf of another user", async () => {
	const administrator = as(await createUser({ username: `psg-marking-admin-${suffix}`, isAdmin: false, roles: ["organization-marking-administrator"] }));
	const instances = [{ id: "object-1", propertyValues: {} }];
	const outcome = await outcomeOf(administrator, { userId: victim.id, objectInstances: instances, psgConfiguration: [group(`m-secret-${suffix}`)] });
	expect(outcome).toBe("success");
});
