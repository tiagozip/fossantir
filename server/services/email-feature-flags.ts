import { kvGet } from "../db";
import { json, type Service } from "../router";

const prefix = "/email-service/api/feature-flags";

export default {
	name: "email-feature-flags",
	prefix,
	async handle({ path, method }) {
		if (path !== prefix || method !== "GET") return undefined;
		const overrides = await kvGet<Record<string, boolean>>("email-service", "feature-flags");
		return json({ features: { CUSTOM_SENDER_DOMAIN: false, ...overrides } });
	},
} satisfies Service;
