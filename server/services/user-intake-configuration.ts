import { kvGet, kvSet, pg, transaction } from "../db";
import { getProvider } from "../lib/accounts";
import { providerId, providerRid } from "../lib/authentication-providers";
import { readEnrollments } from "../lib/enrollment-store";
import { conflict, invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { enrollmentRid } from "../lib/workspace-settings-store";
import { json, type Service } from "../router";

const prefix = "/control-panel/api/user-intake/v2";
const namespace = "user-intake-configuration-v2";
type FormRequest = { formId?: string; name: string; description?: string; sections: unknown[]; settings?: Record<string, unknown> };
type Form = { form: Omit<FormRequest, "settings" | "formId"> & { id: string }; formSettings: Record<string, unknown> };
type Configuration = { version: number; form: Form; supplementalForms: Form[] };
type State = { versions: Configuration[]; settings?: Record<string, unknown> };
const empty = (): State => ({ versions: [] });
const missing = () => resourceNotFound("Default:NotFound");
const asForm = (request: FormRequest, id: string): Form => ({
	form: { id, name: request.name, description: request.description, sections: request.sections },
	formSettings: request.settings ?? {},
});
const validForm = (value: FormRequest | undefined) => value && typeof value.name === "string" && Array.isArray(value.sections) && (value.formId === undefined || (typeof value.formId === "string" && value.formId.length > 0));
const attributesOf = (value: unknown, names: Set<string>) => {
	if (Array.isArray(value)) {
		for (const child of value) attributesOf(child, names);
		return;
	}
	if (!value || typeof value !== "object") return;
	const entry = value as Record<string, unknown>;
	if (typeof entry.attributeName === "string") names.add(entry.attributeName);
	for (const child of Object.values(entry)) attributesOf(child, names);
};

const svc: Service = {
	name: "user-intake-configuration",
	prefix,
	handle: async ({ path, method, body, url }) => {
		const parts = path.slice(prefix.length).split("/").filter(Boolean).map(decodeURIComponent);
		if (method === "GET" && parts.length === 2 && parts[1] === "attributes") {
			if (!Object.hasOwn((await readEnrollments()).enrollments, parts[0])) return missing();
			const rows = await pg`select k.value from kv k
				join auth_providers p on k.key = ${providerRid("")} || p.id
				left join authentication_provider_administration a on a.provider_id = p.id
				where k.namespace = ${namespace} and coalesce(a.enrollment_rid, ${enrollmentRid}) = ${parts[0]}`;
			const names = new Set<string>();
			for (const row of rows) {
				const state = row.value as State;
				const published = state.versions.find((v) => v.version === state.settings?.publishedConfigurationVersion);
				if (published) attributesOf(published, names);
			}
			return json([...names].sort());
		}
		if (parts[0] !== "providers" || parts.length < 2 || parts.length > 3 || (parts[2] && parts[2] !== "settings")) return undefined;
		const provider = await getProvider(providerId(parts[1]));
		if (!provider) return missing();
		const rid = providerRid(provider.id);
		if (method === "GET") {
			const state = await kvGet<State>(namespace, rid) ?? empty();
			if (parts[2] === "settings") return json(state.settings ?? {});
			const version = url.searchParams.get("version");
			const configuration = version === null ? state.versions.at(-1) : state.versions.find((v) => v.version === Number(version));
			return configuration ? json(configuration) : missing();
		}
		if (method !== "PUT") return undefined;
		if (!currentUser().isAdmin) return permissionDenied();
		const raw = await body();
		return transaction(async () => {
			await pg`select pg_advisory_xact_lock(hashtext(${namespace}), hashtext(${rid}))`;
			const state = await kvGet<State>(namespace, rid) ?? empty();
			if (parts[2] === "settings") {
				if (!raw || typeof raw !== "object" || Array.isArray(raw)) return invalidArgument();
				for (const key of ["minimumRequiredConfigurationVersion", "publishedConfigurationVersion"]) {
					const version = raw[key];
					if (version !== undefined && (!Number.isInteger(version) || version < -1 || (version > 0 && !state.versions.some((v) => v.version === version)))) return invalidArgument("Default:InvalidArgument", { field: key });
				}
				if ((raw.minimumRequiredConfigurationVersion ?? 0) > (raw.publishedConfigurationVersion ?? 0)) return conflict("Default:Conflict", { message: "Required configuration must not exceed published configuration" });
				state.settings = raw;
				await kvSet(namespace, rid, state);
				return new Response(null, { status: 204 });
			}
			if (!validForm(raw?.form) || (raw.supplementalForms !== undefined && (!Array.isArray(raw.supplementalForms) || !raw.supplementalForms.every(validForm)))) return invalidArgument();
			const previous = state.versions.at(-1);
			const configuration: Configuration = { version: (previous?.version ?? 0) + 1, form: asForm(raw.form, previous?.form.form.id ?? crypto.randomUUID()), supplementalForms: (raw.supplementalForms ?? []).map((form: FormRequest) => asForm(form, form.formId ?? crypto.randomUUID())) };
			const formIds = [configuration.form, ...configuration.supplementalForms].map(({ form }) => form.id);
			if (new Set(formIds).size !== formIds.length) return invalidArgument("Default:InvalidArgument", { field: "formId" });
			state.versions.push(configuration);
			await kvSet(namespace, rid, state);
			return json(configuration);
		});
	},
};
export default svc;
