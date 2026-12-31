import { afterAll, beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import aiFde from "../services/ai-fde";

const suffix = crypto.randomUUID().slice(0, 8);
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
const as = (u: { id: string; username: string }): CurrentUser => ({ id: u.id, username: u.username, displayName: u.username, email: "", isAdmin: false });

let alice: CurrentUser;
let bob: CurrentUser;

const call = async (user: CurrentUser, method: string, namespace: string, payload?: unknown) => {
	const url = new URL(`http://localhost/ai-fde/api/internal-config/namespace/${namespace}`);
	const response = await userContext.run(user, () =>
		aiFde.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => payload }),
	);
	if (!response) throw new Error("unhandled");
	return { status: response.status, body: await response.json() };
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	const a = await createUser({ username: `sv12d-alice-${suffix}`, isAdmin: false });
	const b = await createUser({ username: `sv12d-bob-${suffix}`, isAdmin: false });
	alice = as(a);
	bob = as(b);
	const orgA = createOrganization(`sv12d-org-a-${suffix}`);
	const orgB = createOrganization(`sv12d-org-b-${suffix}`);
	setOrganizationMembers(orgA.rid, [a.id]);
	setOrganizationMembers(orgB.rid, [b.id]);
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

test("an ungoverned namespace config is private to the user who wrote it", async () => {
	const namespace = `ri.aip.main.space.sv12d-${suffix}`;
	const write = await call(alice, "POST", namespace, { config: { secret: "aliceonly" } });
	expect(write.status).toBe(200);
	const foreignRead = await call(bob, "GET", namespace);
	expect(foreignRead.status).toBe(403);
	const foreignWrite = await call(bob, "POST", namespace, { config: { secret: "bobpwn" } });
	expect(foreignWrite.status).toBe(403);
	const ownRead = await call(alice, "GET", namespace);
	expect(ownRead.body.config).toEqual({ secret: "aliceonly" });
});
