import { expect, test } from "bun:test";
import type { Ctx } from "../router";
import supportManager from "./support-manager";

test("support-manager: ticket crud", async () => {
	let res = await supportManager.handle({
		method: "GET",
		path: "/support-manager/api/tickets",
		body: async () => undefined,
	} as unknown as Ctx);
	expect(res?.status).toBe(200);
	let data = await res?.json();
	const initialLen = data.values.length;

	res = await supportManager.handle({
		method: "POST",
		path: "/support-manager/api/tickets",
		body: async () => ({ subject: "test", description: "test desc" }),
	} as unknown as Ctx);
	expect(res?.status).toBe(200);
	const ticket = await res?.json();
	expect(ticket.subject).toBe("test");
	expect(ticket.rid).toStartWith("ri.support-manager.main.ticket.");

	res = await supportManager.handle({
		method: "GET",
		path: "/support-manager/api/tickets",
		body: async () => undefined,
	} as unknown as Ctx);
	data = await res?.json();
	expect(data.values.length).toBe(initialLen + 1);
	expect(
		data.values.some((t: Record<string, unknown>) => t.rid === ticket.rid),
	).toBeTrue();

	res = await supportManager.handle({
		method: "GET",
		path: `/support-manager/api/tickets/${ticket.rid}`,
		body: async () => undefined,
	} as unknown as Ctx);
	expect(res?.status).toBe(200);
	const fetched = await res?.json();
	expect(fetched.rid).toBe(ticket.rid);

	res = await supportManager.handle({
		method: "DELETE",
		path: `/support-manager/api/tickets/${ticket.rid}`,
		body: async () => undefined,
	} as unknown as Ctx);
	expect(res?.status).toBe(204);

	res = await supportManager.handle({
		method: "GET",
		path: `/support-manager/api/tickets/${ticket.rid}`,
		body: async () => undefined,
	} as unknown as Ctx);
	expect(res?.status).toBe(404);
});
