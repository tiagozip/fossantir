import { pg } from "../db";
import { authorize, WRITE } from "../lib/access";
import { conjureErrorResponse } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { type Service, json } from "../router";
import { magritteSourceOf } from "./magritte-coordinator";

const prefix = "/magritte-coordinator/api/artifacts-drivers";
const coordinates = async (source: string) => (await pg`select coordinate from magritte_drivers where source_id = ${source} order by coordinate`).map(row => row.coordinate as string);
const canWriteSource = async (source: string) => {
	const user = currentUser();
	if (!user.isAdmin && magritteSourceOf(source)?.createdBy !== user.id) return false;
	return (await authorize(source, WRITE)).allowed;
};
const service: Service = {
	name: "artifacts-drivers",
	prefix,
	handle: async (ctx) => {
		const path = ctx.path.slice(prefix.length);
		if (ctx.method === "PUT" && path === "/drivers/sources/bulk") {
			const body = await ctx.body();
			const sources = Array.isArray(body) ? body : body?.sourceIds;
			if (!Array.isArray(sources) || sources.some(source => typeof source !== "string")) return conjureErrorResponse("INVALID_ARGUMENT");
			const bySource = new Map<string, string[]>(sources.map((source) => [source, []]));
			const rows = await pg`select source_id, coordinate from magritte_drivers where source_id = any(${[...bySource.keys()]}::text[]) order by coordinate`;
			for (const row of rows) bySource.get(row.source_id)?.push(row.coordinate);
			return json({ sourceIdToDriverMavenCoordinates: Object.fromEntries(bySource) });
		}
		const upload = path.match(/^\/driver\/([^/]+)\/([^/]+)$/);
		if (ctx.method === "PUT" && upload) {
			const source = decodeURIComponent(upload[1]);
			const coordinate = decodeURIComponent(upload[2]);
			if (!(await canWriteSource(source))) return conjureErrorResponse("PERMISSION_DENIED");
			const bytes = Buffer.from(await ctx.req.arrayBuffer());
			await pg`insert into magritte_drivers (source_id, coordinate, archive) values (${source}, ${coordinate}, ${bytes}) on conflict (source_id, coordinate) do update set archive = excluded.archive`;
			return new Response(null, { status: 204 });
		}
		const match = path.match(/^\/drivers\/([^/]+)$/);
		if (!match) return;
		const source = decodeURIComponent(match[1]);
		if (ctx.method === "GET") return json({ driverMavenCoordinates: await coordinates(source) });
		if (ctx.method !== "DELETE") return;
		const body = await ctx.body();
		const requested = body?.driverMavenCoordinates;
		if (!Array.isArray(requested) || requested.some((coordinate) => typeof coordinate !== "string")) return conjureErrorResponse("INVALID_ARGUMENT");
		if (!(await canWriteSource(source))) return conjureErrorResponse("PERMISSION_DENIED");
		await pg`delete from magritte_drivers where source_id = ${source} and coordinate = any(${requested}::text[])`;
		return new Response(null, { status: 204 });
	},
};
export default service;
