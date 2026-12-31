import { describe, expect, test } from "bun:test";
import { fallbackUser, userContext } from "../lib/current-user";
import svc from "./control-panel";

describe("control-panel", () => {
	const req = async (path: string, method = "GET") => {
		const request = new Request(`http://localhost${path}`, { method });
		const res = await svc.handle({
			req: request,
			path,
			method,
			body: () => request.json(),
			url: new URL(request.url),
		});
		if (res) return res.json();
		return null;
	};

	test("user settings and enrollment defaults", async () => {
		const settings = await userContext.run({ ...fallbackUser, id: crypto.randomUUID() }, () =>
			req("/control-panel/api/user-settings"),
		);
		expect(settings).toEqual({ favorites: [] });

		const ingress = await req("/control-panel/api/ingress/enrollment/test-rid");
		expect(ingress).toEqual({
			rid: "test-rid",
			domains: [],
			maxCidrsPerDomain: 500,
			palantirAccessEnabled: true,
			ingressConfiguration: {
				allowedCidrGroups: [],
				allowedProxyProtocolCidrGroups: [],
				allowedCountries: [],
			},
		});

		expect(
			await req("/control-panel/api/ingress/enrollment/test-rid/availability"),
		).toEqual(true);

		expect(
			await req("/control-panel/api/cors/enrollment/test-rid/is-available"),
		).toEqual(false);
	});
});
