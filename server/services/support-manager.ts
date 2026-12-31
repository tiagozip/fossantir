import { pg } from "../db";
import { currentUser } from "../lib/current-user";
import { type Ctx, json, type Service } from "../router";

const prefix = "/support-manager/api";

export default {
	name: "support-manager",
	prefix,
	async handle(ctx: Ctx) {
		const path = ctx.path.slice(prefix.length);
		if (path === "/tickets" && ctx.method === "GET") {
			const user = currentUser();
			const rows = user.isAdmin
				? await pg`
				select rid, subject, description, status, created_by as "createdBy", created_at as "createdAt"
				from support_tickets
				order by created_at desc
			`
				: await pg`
				select rid, subject, description, status, created_by as "createdBy", created_at as "createdAt"
				from support_tickets
				where created_by = ${user.id}
				order by created_at desc
			`;
			return json({ values: rows, nextPageToken: null });
		}
		if (path === "/tickets" && ctx.method === "POST") {
			const body = await ctx.body();
			if (typeof body?.subject !== "string" || !body.subject.trim()) {
				return json(
					{
						errorCode: "INVALID_ARGUMENT",
						errorName: "SupportManager:InvalidTicket",
					},
					{ status: 400 },
				);
			}
			const rid = `ri.support-manager.main.ticket.${crypto.randomUUID()}`;
			const ticket = {
				rid,
				subject: body.subject,
				description:
					typeof body.description === "string" ? body.description : "",
				status: "OPEN",
				createdBy: currentUser().id,
				createdAt: new Date().toISOString(),
			};
			await pg`
				insert into support_tickets (rid, subject, description, status, created_by, created_at)
				values (${ticket.rid}, ${ticket.subject}, ${ticket.description}, ${ticket.status}, ${ticket.createdBy}, ${ticket.createdAt})
			`;
			return json(ticket);
		}
		const match = /^\/tickets\/([^/]+)$/.exec(path);
		if (match && ["GET", "DELETE"].includes(ctx.method)) {
			const [ticket] = await pg`
				select rid, subject, description, status, created_by as "createdBy", created_at as "createdAt"
				from support_tickets
				where rid = ${match[1]}
			`;
			if (!ticket || (!currentUser().isAdmin && ticket.createdBy !== currentUser().id)) {
				return json(
					{
						errorCode: "NOT_FOUND",
						errorName: "SupportManager:TicketNotFound",
					},
					{ status: 404 },
				);
			}
			if (ctx.method === "GET") return json(ticket);
			await pg`delete from support_tickets where rid = ${match[1]}`;
			return new Response(null, { status: 204 });
		}
		return undefined;
	},
} satisfies Service;
