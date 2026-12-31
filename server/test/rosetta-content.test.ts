import { expect, test } from "bun:test";
import { readRosetta } from "../lib/rosetta-store";
import { conjureRequest as call } from "./helpers/conjure-request";

test("publish, read and remove custom documentation and Conjure definitions", async () => {
	const productId = `product-${crypto.randomUUID()}`;
	const payload = { products: [{ productId, title: "Catalog", pages: [{ reference: "overview", title: "Overview", content: "<h1>Catalog</h1>" }], services: [{ serviceId: productId, title: "Catalog API", definition: { version: 1, services: [{ serviceName: "Catalog" }] } }] }], general: [{ reference: "license", title: "License", content: "Local license", section: "legal" }] };
	const published = await call("POST", "/documentation/api/publish", payload);
	expect(published.status).toBe(204);
	expect((await readRosetta()).products[productId].title).toBe("Catalog");
	expect((await (await call("GET", `/documentation/api/documentation/product/${productId}/overview`)).json()).content).toBe("<h1>Catalog</h1>");
	expect((await (await call("GET", "/documentation/api/documentation/general/license")).json()).title).toBe("License");
	expect((await (await call("GET", `/documentation/api/conjure/service/${productId}`)).json()).services[0].serviceName).toBe("Catalog");
	expect((await call("POST", "/documentation/api/publish", { products: [{ productId }] })).status).toBe(400);
	expect((await call("DELETE", `/documentation/api/documentation/custom/${productId}`)).status).toBe(204);
	expect((await readRosetta()).products[productId]).toBeUndefined();
	expect((await call("GET", `/documentation/api/documentation/product/${productId}/overview`)).status).toBe(404);
	expect((await call("GET", `/documentation/api/conjure/service/${productId}`)).status).toBe(404);
});
