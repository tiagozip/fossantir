import { AsyncLocalStorage } from "node:async_hooks";

export type CurrentUser = {
	id: string;
	username: string;
	displayName: string;
	email: string;
	isAdmin: boolean;
	roles?: string[];
	directRoles?: string[];
	inheritedRoles?: string[];
	sessionId?: string;
	tokenId?: string;
};

export const LEGACY_USER_ID = "78cdaabc-5f0d-49d8-a4c1-5251f635f027";

export const fallbackUser: CurrentUser = {
	id: LEGACY_USER_ID,
	username: "admin",
	displayName: "Admin",
	email: "admin@example.com",
	isAdmin: true,
	roles: ["organization-administrator"],
	directRoles: ["organization-administrator"],
	inheritedRoles: [],
};

export const userContext = new AsyncLocalStorage<CurrentUser>();

export const currentUser = () => userContext.getStore() ?? fallbackUser;

export const hasCurrentOrganizationRole = (roleId: string): boolean => {
	const user = currentUser();
	if (user.isAdmin) return true;
	return Boolean(user.roles?.includes(roleId));
};

export const canManagePrincipalRoles = (groupRoles: readonly string[]): boolean => {
	const user = currentUser();
	if (user.isAdmin) return true;
	const held = new Set(user.roles ?? []);
	return groupRoles.every((role) => held.has(role));
};
