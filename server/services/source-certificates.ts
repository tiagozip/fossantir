import { invalidArgument, permissionDenied } from "../lib/conjure";
import { deleteCredential, putCredential, readCredential } from "../lib/credentials";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";

const prefix = "/magritte-coordinator/api/source-certificates";
type Pem = { type: "pem"; pem: string };
const isPem = (value: unknown): value is Pem =>
	!!value && typeof value === "object" && "type" in value && value.type === "pem" && "pem" in value && typeof value.pem === "string";
const publicPem = ({ pem }: Pem): Pem => ({ type: "pem", pem });

type Certificates = {
	server: Record<string, Pem>;
	client: Record<string, { privateKey?: Pem | null; certificates: Pem[] }>;
};
const load = async (sourceId: string): Promise<Certificates> => (await readCredential<Certificates>("source-certificates", sourceId)) ?? { server: {}, client: {} };
const redact = (client: Certificates["client"]) =>
	Object.fromEntries(Object.entries(client).map(([alias, entry]) => [alias, entry.certificates]));

export default {
	name: "source-certificates",
	prefix,
	async handle({ path, method, body }) {
		const match = path.slice(prefix.length).match(/^\/source\/([^/]+)(?:\/(redacted|server|client)(?:\/([^/]+))?)?$/);
		if (!match) return undefined;
		const sourceId = decodeURIComponent(match[1]);
		const part = match[2];
		const alias = match[3] && decodeURIComponent(match[3]);
		const data = await load(sourceId);
		if (method === "GET" && !part) {
			if (!currentUser().isAdmin) return permissionDenied();
			return json(data);
		}
		if (method === "GET" && part === "redacted" && !alias) return json({ server: data.server, client: redact(data.client) });
		if (!alias || (part !== "server" && part !== "client")) return undefined;
		if (method === "PUT") {
			if (!currentUser().isAdmin) return permissionDenied();
			const value = await body();
			if (part === "server") {
				if (!isPem(value)) return invalidArgument();
				data.server = { ...data.server, [alias]: publicPem(value) };
			} else {
				if (!Array.isArray(value?.certificates) || !value.certificates.every(isPem) || (value.privateKey != null && !isPem(value.privateKey)))
					return invalidArgument();
				data.client = { ...data.client, [alias]: { privateKey: value.privateKey == null ? value.privateKey : publicPem(value.privateKey), certificates: value.certificates.map(publicPem) } };
			}
			await putCredential("source-certificates", sourceId, data);
			return new Response(null, { status: 204 });
		}
		if (method === "DELETE") {
			if (!currentUser().isAdmin) return permissionDenied();
			delete data[part][alias];
			if (Object.keys(data.server).length || Object.keys(data.client).length)
				await putCredential("source-certificates", sourceId, data);
			else await deleteCredential("source-certificates", sourceId);
			return new Response(null, { status: 204 });
		}
		return undefined;
	},
} satisfies Service;
