import { beforeAll, expect, test } from "bun:test";
import { kvGet, kvSet, pg } from "../db";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

test("email feature flags reflect the stored enrollment configuration", async () => {
	const path = "/email-service/api/feature-flags";
	const url = new URL(path, "http://localhost");
	const read = async () => {
		const result = await dispatch(new Request(url), url, path);
		expect(result?.status).toBe(200);
		return result?.json();
	};
	const previous = await kvGet<Record<string, boolean>>("email-service", "feature-flags");
	try {
		await pg`delete from kv where namespace = 'email-service' and key = 'feature-flags'`;
		expect(await read()).toEqual({ features: { CUSTOM_SENDER_DOMAIN: false } });
		await kvSet("email-service", "feature-flags", {});
		expect(await read()).toEqual({ features: { CUSTOM_SENDER_DOMAIN: false } });
		await kvSet("email-service", "feature-flags", { CUSTOM_SENDER_DOMAIN: true });
		expect(await read()).toEqual({ features: { CUSTOM_SENDER_DOMAIN: true } });
		await kvSet("email-service", "feature-flags", { CUSTOM_SENDER_DOMAIN: false });
		expect(await read()).toEqual({ features: { CUSTOM_SENDER_DOMAIN: false } });
		await kvSet("email-service", "feature-flags", { CUSTOM_SENDER_DOMAIN: true, LOCAL_PREVIEW: true });
		expect(await read()).toEqual({ features: { CUSTOM_SENDER_DOMAIN: true, LOCAL_PREVIEW: true } });
		await kvSet("email-service", "feature-flags", { LOCAL_PREVIEW: false });
		expect(await read()).toEqual({ features: { CUSTOM_SENDER_DOMAIN: false, LOCAL_PREVIEW: false } });
		await kvSet("email-service", "feature-flags", {});
		expect(await read()).toEqual({ features: { CUSTOM_SENDER_DOMAIN: false } });
	} finally {
		await kvSet("email-service", "feature-flags", previous ?? {});
	}
});
