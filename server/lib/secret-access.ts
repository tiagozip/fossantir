import { kvGet } from "../db";
import { isSecretRef } from "../query/connections";
import { AccessDeniedError, authorize, READ } from "./access";
import { type CurrentUser, currentUser } from "./current-user";

const CONNECTION_CREDENTIAL = /^cred:connection\/([A-Za-z0-9_-]+)$/;
const NAMED_CREDENTIAL = /^cred:magritte-credential\/([A-Za-z0-9_.:-]+)$/;

export const secretRefsOf = (value: unknown, into: Set<string> = new Set(), depth = 0): Set<string> => {
	if (depth > 12) return into;
	if (isSecretRef(value)) into.add(value);
	else if (Array.isArray(value)) for (const entry of value) secretRefsOf(entry, into, depth + 1);
	else if (value && typeof value === "object")
		for (const entry of Object.values(value)) secretRefsOf(entry, into, depth + 1);
	return into;
};

export const secretRefReadable = async (ref: string, user: CurrentUser = currentUser()) => {
	if (user.isAdmin) return true;
	const named = ref.match(NAMED_CREDENTIAL);
	if (named)
		return ((await kvGet<{ credentialId: string; createdBy: string }[]>("magritte-coordinator", "credentials")) ?? []).some(
			(entry) => entry.credentialId === named[1] && entry.createdBy === user.id,
		);
	const match = ref.match(CONNECTION_CREDENTIAL);
	if (!match) return false;
	return (await authorize(`ri.fossantir.main.credential.${match[1]}`, READ, user)).allowed;
};

export const unreadableSecretRefs = async (value: unknown, user: CurrentUser = currentUser()) => {
	const refused: string[] = [];
	for (const ref of secretRefsOf(value)) if (!(await secretRefReadable(ref, user))) refused.push(ref);
	return refused;
};

export const assertSecretRefsReadable = async (value: unknown, resource: string, user: CurrentUser = currentUser()) => {
	if (!(await unreadableSecretRefs(value, user)).length) return;
	throw new AccessDeniedError({ allowed: false, resource, operation: "secret-ref:read", reason: "role" });
};
