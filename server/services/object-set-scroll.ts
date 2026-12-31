import { invalidArgument, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";
import { pageObjectSet } from "./object-set-service";

const prefix = "/ai-fde/api/scroll";
const objectSetPrefix = "/object-set-service/api/scroll";
type Scroll = {
	objectSet: unknown;
	sort: unknown[];
	propertySet?: unknown;
	pageSize: number;
	offset: string | null;
	locatorsOnly: boolean;
	owner: string;
	expires: number;
};
const cursors = new Map<string, Scroll>();

const nextCursor = (session: Scroll, offset: string) => {
	const token = crypto.randomUUID();
	cursors.set(token, { ...session, offset });
	if (cursors.size > 1000) {
		const oldest = cursors.keys().next().value;
		if (oldest) cursors.delete(oldest);
	}
	return token;
};

const service = {
	name: "object-set-scroll",
	prefix,
	async handle({ path, method, body }) {
		if (method !== "POST") return;
		const rest = path.slice(prefix.length);
		if (!["/initial", "/next", "/locators/initial", "/locators/next"].includes(rest)) return;
		const locatorsOnly = rest.startsWith("/locators/");
		const input = await body();
		if (!input || typeof input !== "object") return invalidArgument();
		const data = input as Record<string, unknown>;
		const token = data.scrollToken ?? data.nextPageToken ?? data.pageToken;
		const owner = currentUser().id;
		const session: Scroll | undefined = rest.endsWith("/next")
			? typeof token === "string" ? cursors.get(token) : undefined
			: {
				objectSet: data.objectSet,
				sort: Array.isArray(data.sort) ? data.sort : [],
				propertySet: data.propertySet,
				pageSize: Math.min(500, Math.max(1, Math.trunc(Number(data.pageSize) || 100))),
				offset: null,
				locatorsOnly,
				owner,
				expires: Date.now() + 5 * 60_000,
			};
		if (!session || session.owner !== owner || session.locatorsOnly !== locatorsOnly || session.expires <= Date.now())
			return resourceNotFound();
		if (!session.objectSet) return invalidArgument();
		const page = await pageObjectSet(session.objectSet, session.sort, session.pageSize, session.offset, session.propertySet);
		const next = page.next ? nextCursor(session, page.next) : null;
		const paging = { nextPageToken: next, scrollToken: next, totalCount: page.total };
		if (locatorsOnly) {
			const locators = page.objects.map((object) => ({
				type: "objectRid",
				objectRid: object.objectRid ?? object.rid,
			}));
			return json({ ...paging, objects: [], locators });
		}
		return json({ ...paging, objects: page.objects });
	},
} satisfies Service;

export const objectSetServiceScroll = {
	name: "object-set-service-scroll",
	prefix: objectSetPrefix,
	handle: async (ctx) =>
		service.handle({ ...ctx, path: `${prefix}${ctx.path.slice(objectSetPrefix.length)}` }),
} satisfies Service;

export default service;
