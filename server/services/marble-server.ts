import type { Service } from "../router";

export const marbleServer: Service = {
	name: "marble-server",
	prefix: "/marble-server/api",
	handle: async (ctx) => {
		if (ctx.path.startsWith("/marble-server/api/tiles/")) {
			return new Response(null, { status: 204 });
		}
		
		return new Response("{}", {
			status: 200,
			headers: { "content-type": "application/json; charset=utf-8" },
		});
	},
};
