import type { Service } from "../router";

export const marketplaceCall = (service: Service) => async (path: string, method = "GET", payload?: unknown) => {
	const url = new URL(`http://localhost/marketplace/api${path}`);
	const req = new Request(url, { method, body: payload instanceof Uint8Array ? payload : payload === undefined ? undefined : JSON.stringify(payload) });
	const response = await service.handle({ req, url, path: url.pathname, method, body: async () => payload });
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);
	if (response.headers.get("content-type") === "application/octet-stream") return new Uint8Array(await response.arrayBuffer());
	return response.json();
};
