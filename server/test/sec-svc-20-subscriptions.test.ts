import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let origin = "";
let admin = { cookie: "" };
let bob = { cookie: "" };

beforeAll(async () => {
	server = await startServer("fossantir_sec_svc_20_sub", {
		FOSSANTIR_ADMIN_USERNAME: "root",
		FOSSANTIR_ADMIN_PASSWORD: "root password 1",
	});
	origin = server.origin;
	admin = await login(origin, "root", "root password 1");
	const created = await fetch(`${origin}/fossantir/api/admin/users`, {
		method: "POST",
		headers: { "content-type": "application/json", cookie: admin.cookie },
		body: JSON.stringify({ username: "bob", password: "bob password 1" }),
	});
	expect(created.status).toBe(200);
	bob = await login(origin, "bob", "bob password 1");
}, 180_000);

afterAll(() => server.stop());

const exchange = (cookie: string, message: unknown) =>
	new Promise<Record<string, any>[]>((resolve, reject) => {
		const frames: Record<string, any>[] = [];
		const socket = new WebSocket(`${origin.replace("http", "ws")}/graphql-gateway/ws/subscription`, {
			headers: { cookie },
		} as never);
		socket.onopen = () => socket.send(JSON.stringify(message));
		socket.onmessage = (event) => {
			frames.push(JSON.parse(String(event.data)));
			if (frames.some((frame) => frame.data)) {
				socket.close();
				resolve(frames);
			}
		};
		socket.onerror = () => reject(new Error("socket error"));
		setTimeout(() => {
			socket.close();
			resolve(frames);
		}, 8000);
	});

test("a subscription socket never resolves other fields as the fallback admin", async () => {
	const frames = await exchange(bob.cookie, {
		operationName: "ReadWriteAppDeploymentStatusSubscription",
		query: "subscription ReadWriteAppDeploymentStatusSubscription($deploymentRid: RID!) { containerDeploymentStatusUpdated(rid: $deploymentRid) { status { __typename } } }",
		variables: { deploymentRid: "ri.foundry-container-service.main.deployment.none" },
	});
	expect(frames.find((frame) => frame.data)?.data?.containerDeploymentStatusUpdated).toBeNull();
	const whoami = await exchange(bob.cookie, {
		operationName: "ReadWriteAppDeploymentStatusSubscription",
		query: "query Whoami { currentUser { username } }",
		variables: {},
	});
	expect(whoami.find((frame) => frame.data)?.data?.currentUser).toBeUndefined();
});

test("a subscription socket only runs the subscription it names", async () => {
	const frames = await exchange(bob.cookie, {
		operationName: "ReadWriteAppDeploymentStatusSubscription",
		query: "query Sneaky { trashResources(rids: [\"ri.compass.main.folder.0\"]) { rid } }",
		variables: {},
	});
	const data = frames.find((frame) => frame.data)?.data;
	expect(data?.trashResources).toBeUndefined();
});
