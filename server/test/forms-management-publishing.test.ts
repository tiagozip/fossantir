import { expect, test } from "bun:test";
import { registerExtraSeed } from "../lib/seed-extra";
import forms, { formsPublishing } from "../services/fforms";

registerExtraSeed();
const request = async (service: typeof forms, method: string, path: string, value?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, { method, body: value === undefined ? undefined : JSON.stringify(value) });
	const response = await service.handle({ req, url, path, method, body: async () => value });
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	const text = await response.text();
	return { status: response.status, value: text ? JSON.parse(text) : undefined };
};
test("publish exposes the selected form version through the shared forms store", async () => {
	const created = await request(forms, "POST", "/fforms-server/api/forms/v1/create", {
		name: "Publish test",
		origin: { type: "objectType", objectType: { objectTypeId: "customers" } },
	});
	expect(created.status).toBe(200);
	const id = created.value.formId;
	const path = `/ai-fde/api/forms/v1/publish/${id}/1`;
	expect((await request(formsPublishing, "POST", path)).status).toBe(204);
	const published = await request(forms, "GET", `/fforms-server/api/definitions/v1/published/${id}/V1`);
	expect(published.status).toBe(200);
	expect(published.value.locator).toEqual({ formId: id, formVersion: 1 });
	expect((await request(formsPublishing, "POST", `/ai-fde/api/forms/v1/publish/${id}/9`)).status).toBe(404);
});
