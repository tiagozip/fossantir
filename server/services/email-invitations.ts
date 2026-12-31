import { AccountError } from "../lib/accounts";
import { currentUser } from "../lib/current-user";
import { acceptInvitation, createInvitation, invitationForToken, listInvitations, revokeInvitation } from "../lib/invitations";
import { sendMail, smtpConfig } from "../lib/mailer";
import { type Service } from "../router";

const error = (reason: unknown) => Response.json({ error: reason instanceof Error ? reason.message : "invalid request" }, { status: reason instanceof AccountError ? reason.status : 400 });
export const invitations: Service = {
	name: "email-invitations",
	prefix: "/fossantir/api/admin/invitations",
	handle: async ({ method, path, body }) => {
		if (!currentUser().isAdmin) return error(new AccountError("admin required", 403));
		const id = path.match(/^\/fossantir\/api\/admin\/invitations\/([a-f0-9-]+)$/)?.[1];
		try {
			if (method === "GET" && !id) return Response.json(await listInvitations());
			if (method === "POST" && !id) {
				if (!smtpConfig()) return error(new AccountError("configure SMTP before inviting users", 503));
				const origin = process.env.FOSSANTIR_PUBLIC_URL;
				if (!origin) return error(new AccountError("configure FOSSANTIR_PUBLIC_URL before inviting users", 503));
				const input = await body();
				const { invitation, token } = await createInvitation(String(input.email ?? ""), input.displayName);
				const link = `${new URL(origin).origin}/login/invite/${encodeURIComponent(token)}`;
				if (!await sendMail({ to: invitation.email, subject: "Your fossantir invitation", text: `You have been invited to fossantir. Set your password using this one-time link (valid for 72 hours):\n\n${link}\n` })) {
					await revokeInvitation(invitation.id);
					return error(new AccountError("could not send invitation email", 503));
				}
				return Response.json(invitation, { status: 201 });
			}
			if (method === "DELETE" && id) { await revokeInvitation(id); return new Response(null, { status: 204 }); }
			return undefined;
		} catch (reason) { return error(reason); }
	},
};

export const invitationAcceptance: Service = {
	name: "invitation-acceptance",
	prefix: "/login/invite",
	handle: async ({ method, path, body }) => {
		const token = path.match(/^\/login\/invite\/([a-zA-Z0-9_-]+)$/)?.[1];
		if (!token) return undefined;
		try {
			const invitation = await invitationForToken(token);
			if (!invitation || invitation.acceptedAt || Date.parse(invitation.expiresAt) <= Date.now()) return error(new AccountError("that invitation is invalid or expired", 410));
			if (method === "GET") return new Response(`<!doctype html><html><head><meta charset="utf-8"><title>Accept invitation</title></head><body><h1>Join fossantir</h1><p>${Bun.escapeHTML(invitation.email)}</p><form method="post"><label>Display name<input name="displayName" autocomplete="name"></label><label>Password<input name="password" type="password" autocomplete="new-password" required minlength="8"></label><button>Set password</button></form></body></html>`, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "content-security-policy": "default-src 'none'; form-action 'self'; frame-ancestors 'none'" } });
			if (method === "POST") {
				const input = await body();
				const user = await acceptInvitation(token, String(input.password ?? ""), typeof input.displayName === "string" ? input.displayName : undefined);
				return Response.json({ ok: true, username: user.username, login: "/login" });
			}
			return undefined;
		} catch (reason) { return error(reason); }
	},
};
