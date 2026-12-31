export type Call = {
	method: string;
	path: string;
	query: Record<string, string>;
	headers: Record<string, string>;
	body: unknown;
};

export type Handler = (
	call: Call,
) => Response | Record<string, unknown> | unknown[];

export const startMock = () => {
	const state = {
		calls: [] as Call[],
		routes: new Map<string, Handler>(),
		base: "",
		route: (key: string, handler: Handler) => state.routes.set(key, handler),
		reset: () => {
			state.calls = [];
			state.routes = new Map();
		},
		stop: () => server.stop(true),
	};
	const server = Bun.serve({
		port: 0,
		hostname: "127.0.0.1",
		fetch: async (req) => {
			const url = new URL(req.url);
			const text = await req.text();
			let body: unknown = text;
			try {
				body = JSON.parse(text);
			} catch {}
			const call: Call = {
				method: req.method,
				path: url.pathname,
				query: Object.fromEntries(url.searchParams),
				headers: Object.fromEntries(req.headers),
				body,
			};
			state.calls.push(call);
			const handler = state.routes.get(`${req.method} ${url.pathname}`);
			if (!handler) return new Response("missing", { status: 404 });
			const out = handler(call);
			return out instanceof Response ? out : Response.json(out);
		},
	});
	state.base = `http://127.0.0.1:${server.port}`;
	return state;
};
