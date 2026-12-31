import { randomBytes, randomUUID } from "node:crypto";
import { pg, transaction } from "../db";
import { AccountError, createUser, findUserByEmail, getUser, setPassword, sha256, updateUser } from "./accounts";

export type Invitation = { id: string; userId: string; email: string; expiresAt: string; acceptedAt: string | null; createdAt: string };
const row = (value: Record<string, unknown>): Invitation => ({ id: String(value.id), userId: String(value.user_id), email: String(value.email), expiresAt: new Date(String(value.expires_at)).toISOString(), acceptedAt: value.accepted_at ? new Date(String(value.accepted_at)).toISOString() : null, createdAt: new Date(String(value.created_at)).toISOString() });

export const listInvitations = async () => (await pg`select * from user_invitations order by created_at desc`).map(row);
export const createInvitation = async (emailInput: string, displayName?: string) => {
	const email = emailInput.trim().toLowerCase();
	if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AccountError("enter a valid email address");
	if (await findUserByEmail(email)) throw new AccountError("an account already uses that email", 409);
	const token = randomBytes(32).toString("base64url");
	const id = randomUUID();
	const usernameBase = email.replace(/[^a-zA-Z0-9._@-]/g, "-").slice(0, 64);
	const expiresAt = new Date(Date.now() + 72 * 3600_000);
	const user = await transaction(async () => {
		const created = await createUser({ username: usernameBase, email, displayName: displayName?.trim() || email.split("@")[0] });
		await updateUser(created.id, { status: "disabled" });
		await pg`insert into user_invitations (id, user_id, token_hash, email, expires_at) values (${id}, ${created.id}, ${sha256(token)}, ${email}, ${expiresAt})`;
		return created;
	});
	return { invitation: { id, userId: user.id, email, expiresAt: expiresAt.toISOString(), acceptedAt: null, createdAt: new Date().toISOString() }, token };
};
export const invitationForToken = async (token: string) => {
	const [value] = await pg`select * from user_invitations where token_hash = ${sha256(token)}`;
	if (!value) return undefined;
	return row(value);
};
export const acceptInvitation = async (token: string, password: string, displayName?: string) => transaction(async () => {
	const [value] = await pg`select * from user_invitations where token_hash = ${sha256(token)} for update`;
	const invitation = value ? row(value) : undefined;
	if (!invitation || invitation.acceptedAt || Date.parse(invitation.expiresAt) <= Date.now()) throw new AccountError("that invitation is invalid or expired", 410);
	const user = await getUser(invitation.userId);
	if (!user) throw new AccountError("that invitation is invalid", 410);
	await setPassword(user.id, password);
	await updateUser(user.id, { displayName: displayName?.trim() || user.displayName, status: "active" });
	await pg`update user_invitations set accepted_at = now() where id = ${invitation.id} and accepted_at is null`;
	return (await getUser(user.id))!;
});
export const revokeInvitation = async (id: string) => {
	const [value] = await pg`delete from user_invitations where id = ${id} and accepted_at is null returning user_id`;
	if (!value) throw new AccountError("invitation not found", 404);
	await pg`delete from users where id = ${value.user_id} and not exists (select 1 from password_credentials where user_id = ${value.user_id})`;
};
