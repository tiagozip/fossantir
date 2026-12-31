import type { Service } from "../router";
import library from "./library-builder";
import approvalPolicy from "./library-builder-approval-policy";
import proposals from "./library-builder-proposals";
import workstate from "./library-builder-workstate";

const mount = (service: Service): Service => ({
	name: `eddie-${service.name}`,
	prefix: service.prefix.replace("/ai-fde/api", "/eddie/api"),
	handle: (ctx) => service.handle({ ...ctx, path: ctx.path.replace("/eddie/api", "/ai-fde/api") }),
});

export const eddieLibraryBuilder = mount(library);
export const eddieLibraryApprovalPolicy = mount(approvalPolicy);
export const eddieLibraryProposals = mount(proposals);
export const eddieLibraryWorkstate = mount(workstate);
