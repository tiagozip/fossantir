import { kvGet, kvSet } from "../db";
import { can } from "../lib/authz";
import { permissionDenied } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { allObjectTypes } from "./ontology-metadata";
import { json, type Ctx, type Service } from "../router";

const base = "/ontology/typemapping/";
const namespace = "ontology-gotham-type-mapping";
const localOntology = "ri.ontology.main.ontology.fossantir";
type Mapping = { uri: string; displayName: string; kind: "object" | "property"; rid: string; propertyType?: unknown };
type Installation = { objectTypeUris?: string[]; propertyTypeUris?: string[] };
const validUris = (value: unknown): value is string[] | undefined =>
	value === undefined || (Array.isArray(value) && value.every((uri) => typeof uri === "string" && uri.length > 0));
const invalid = () => json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument", errorInstanceId: crypto.randomUUID(), parameters: {} }, { status: 400 });

const catalog = (ontologyRid: string) => {
	const objects = ontologyRid === localOntology ? allObjectTypes() : [];
	const mapped: Mapping[] = objects.map((type) => ({
		uri: `gotham://object/${type.apiName}`,
		displayName: type.displayMetadata.displayName,
		kind: "object",
		rid: type.rid,
	}));
	const properties: Mapping[] = objects.flatMap((type) =>
		Object.values(type.propertyTypes).map((property) => ({
			uri: `gotham://property/${type.apiName}/${property.apiName}`,
			displayName: property.displayMetadata.displayName,
			kind: "property" as const,
			rid: property.rid,
			propertyType: property.type,
		})),
	);
	return { objects: mapped, properties };
};

const installation = async (ontologyRid: string, input: Installation) => {
	const { objects, properties } = catalog(ontologyRid);
	const overrides = (await kvGet<Record<string, string>>(namespace, ontologyRid)) ?? {};
	const status = (uris: string[], types: Mapping[]) => Object.fromEntries(
		uris.map((uri) => [uri.toLowerCase(), {
			status: types.some((type) => type.uri.toLowerCase() === uri.toLowerCase())
				? { type: "staged", staged: {} }
				: { type: "notFound", notFound: {} },
			...(overrides[uri.toLowerCase()] && types.some((type) => type.uri.toLowerCase() === uri.toLowerCase()) ? { usageRestriction: overrides[uri.toLowerCase()] } : {}),
		}]),
	);
	return {
		objectTypeStatuses: status(input.objectTypeUris ?? [], objects),
		propertyTypeStatuses: status(input.propertyTypeUris ?? [], properties),
	};
};

export const gothamTypeMapping = async (ctx: Ctx) => {
	const rest = ctx.path.replace(/^\/(?:ai-fde|ontology-metadata)\/api/, "");
	if (!rest.startsWith(base)) return undefined;
	const suffix = rest.slice(base.length);
	const match = suffix.match(/^(getGothamObjectTypes|getGothamPropertyTypes|loadGothamTypeInstallationStatuses)\/([^/]+)$/);
	if (match) {
		const ontologyRid = decodeURIComponent(match[2]);
		if (ctx.method === "GET" && match[1] === "getGothamObjectTypes") {
			const { objects } = catalog(ontologyRid);
			const { objectTypeStatuses } = await installation(ontologyRid, {
				objectTypeUris: objects.map((type) => type.uri),
			});
			return json({ gothamObjectTypesAvailable: objects.map((type) => ({
				displayName: type.displayName, gothamMapping: { uri: type.uri },
				objectTypeRid: type.rid,
				installationStatus: objectTypeStatuses[type.uri.toLowerCase()],
			})) });
		}
		if (ctx.method === "GET" && match[1] === "getGothamPropertyTypes") {
			const { properties } = catalog(ontologyRid);
			const { propertyTypeStatuses } = await installation(ontologyRid, {
				propertyTypeUris: properties.map((type) => type.uri),
			});
			return json({ gothamPropertyTypesAvailable2: properties.map((type) => ({
				displayName: type.displayName,
				sharedPropertyTypeModification: { gothamMapping: { uri: type.uri },
					type: type.propertyType,
					displayMetadata: { displayName: type.displayName } },
				propertyTypeRid: type.rid,
				installationStatus: propertyTypeStatuses[type.uri.toLowerCase()],
			})) });
		}
		if (ctx.method === "PUT" && match[1] === "loadGothamTypeInstallationStatuses") {
			const input = (await ctx.body()) ?? {};
			if (!validUris(input.objectTypeUris) || !validUris(input.propertyTypeUris)) return invalid();
			return json(await installation(ontologyRid, input));
		}
	}
	if (ctx.method === "PUT" && suffix === "checkTranslationEligibility") {
		const input = (await ctx.body()) ?? {};
		if (!validUris(input.objectTypeUris) || !validUris(input.propertyTypeUris) || !validUris(input.gothamTypeUris) || (input.gothamUri !== undefined && typeof input.gothamUri !== "string")) return invalid();
		const ontologyRid = String(input.ontologyRid ?? localOntology);
		if (!(await can(currentUser().id, ontologyRid, "ontology:edit"))) return permissionDenied();
		const { objects, properties } = catalog(ontologyRid);
		const known = [...objects, ...properties];
		const requested = [
			...(input.objectTypeUris ?? []), ...(input.propertyTypeUris ?? []),
			...(input.gothamTypeUris ?? []),
			...(input.gothamUri ? [input.gothamUri] : []),
		];
		const eligible = requested.filter((uri: string) => known.some(
			(type) => type.uri.toLowerCase() === uri.toLowerCase(),
		));
		const rejected = requested.filter((uri: string) => !eligible.includes(uri));
		const previouslyChecked = (await kvGet<Record<string, string>>(namespace, ontologyRid)) ?? {};
		if (requested.length) {
			await kvSet(namespace, ontologyRid, Object.fromEntries([
				...Object.entries(previouslyChecked).filter(([uri]) => !rejected.some((rejectedUri: string) => rejectedUri.toLowerCase() === uri)),
				...eligible.map((uri: string) => [uri.toLowerCase(), "ALLOWED"]),
			]));
		}
		return json({ eligible: rejected.length === 0 && eligible.length > 0,
			eligibleTypeUris: eligible, ineligibleTypeUris: rejected });
	}
	return undefined;
};

export default {
	name: "ontology-gotham-type-mapping",
	prefix: "/ontology-metadata/api/ontology/typemapping",
	handle: gothamTypeMapping,
} satisfies Service;
