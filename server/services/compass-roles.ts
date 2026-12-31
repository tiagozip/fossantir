import type { Service } from "../router";
import roles2 from "./roles2";

const svc: Service = {
	name: "compass-roles",
	prefix: "/multipass/api/roles/v2",
	handle: (ctx) => roles2.handle(ctx),
};

export const compassRoles = svc;
