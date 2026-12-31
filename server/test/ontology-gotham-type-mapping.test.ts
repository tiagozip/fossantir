import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";
import { modifyOntology } from "../lib/ontology-changes";
import { kvGet } from "../db";

const ontology = "ri.ontology.main.ontology.fossantir";
beforeAll(async () => {
	await loadServices();
});

const call = async (method: string, path: string, value?: unknown) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const response = await dispatch(
		new Request(url, {
			method,
			headers: { "content-type": "application/json" },
			body: value === undefined ? undefined : JSON.stringify(value),
		}),
		url,
		url.pathname,
	);
	expect(response?.status).toBe(200);
	if (!response) throw new Error("missing response");
	return response.json();
};

test("gotham object types are derived from the ontology catalog", async () => {
	const body = await call("GET", `/ontology/typemapping/getGothamObjectTypes/${ontology}`);
	const flights = body.gothamObjectTypesAvailable.find(
		(type: { gothamMapping: { uri: string } }) => type.gothamMapping.uri === "gotham://object/flights",
	);
	expect(flights.displayName).toBeTruthy();
	expect(flights.objectTypeRid).toBe("ri.ontology.main.object-type.flights");
	const other = await call("GET", "/ontology/typemapping/getGothamObjectTypes/other");
	expect(other.gothamObjectTypesAvailable).toEqual([]);
});

test("gotham property types list each object type property", async () => {
	const body = await call("GET", `/ontology/typemapping/getGothamPropertyTypes/${ontology}`);
	const uris = body.gothamPropertyTypesAvailable2.map(
		(type: { sharedPropertyTypeModification: { gothamMapping: { uri: string } } }) =>
			type.sharedPropertyTypeModification.gothamMapping.uri,
	);
	expect(uris.some((uri: string) => uri.startsWith("gotham://property/flights/"))).toBe(true);
	expect(new Set(uris).size).toBe(uris.length);
	const property = body.gothamPropertyTypesAvailable2.find((type: { propertyTypeRid: string }) => type.propertyTypeRid.endsWith(".flight_id"));
	expect(property.sharedPropertyTypeModification.type.type).toBe("integer");
	const other = await call("GET", "/ontology/typemapping/getGothamPropertyTypes/other");
	expect(other.gothamPropertyTypesAvailable2).toEqual([]);
});

test("installation statuses are keyed by lowercased uri and distinguish unknown types", async () => {
	const body = await call("PUT", `/ontology/typemapping/loadGothamTypeInstallationStatuses/${ontology}`, {
		objectTypeUris: ["gotham://object/Flights", "gotham://object/nonexistent"],
		propertyTypeUris: [],
	});
	expect(body.objectTypeStatuses["gotham://object/flights"].status.type).toBe("staged");
	expect(body.objectTypeStatuses["gotham://object/nonexistent"].status.type).toBe("notFound");
});

test("translation eligibility accepts known uris, rejects unknown ones and records approvals", async () => {
	const ok = await call("PUT", "/ontology/typemapping/checkTranslationEligibility", {
		ontologyRid: ontology,
		objectTypeUris: ["gotham://object/flights"],
	});
	expect(ok.eligible).toBe(true);
	expect(ok.eligibleTypeUris).toEqual(["gotham://object/flights"]);
	const mixed = await call("PUT", "/ontology/typemapping/checkTranslationEligibility", {
		ontologyRid: ontology,
		objectTypeUris: ["gotham://object/flights", "gotham://object/missing"],
	});
	expect(mixed.eligible).toBe(false);
	expect(mixed.ineligibleTypeUris).toEqual(["gotham://object/missing"]);
	const status = await call("PUT", `/ontology/typemapping/loadGothamTypeInstallationStatuses/${ontology}`, {
		objectTypeUris: ["gotham://object/flights"],
		propertyTypeUris: [],
	});
	expect(status.objectTypeStatuses["gotham://object/flights"].usageRestriction).toBe("ALLOWED");
	const other = await call("PUT", "/ontology/typemapping/loadGothamTypeInstallationStatuses/other", { objectTypeUris: ["gotham://object/flights"] });
	expect(other.objectTypeStatuses["gotham://object/flights"].status.type).toBe("notFound");
	const persisted = await kvGet<Record<string, string>>("ontology-gotham-type-mapping", ontology);
	expect(persisted?.["gotham://object/flights"]).toBe("ALLOWED");
});

test("catalog lists and eligibility track persisted ontology mutations", async () => {
	const name = `mapping_probe_${crypto.randomUUID().replaceAll("-", "")}`;
	const rid = `ri.ontology.main.object-type.${name}`;
	const uri = `gotham://object/${name}`;
	await modifyOntology({ objectTypes: { probe: { type: "create", create: { objectType: {
		apiName: name, displayMetadata: { displayName: "Mapping probe" },
		propertyTypes: { id: { id: "id", type: { type: "string" } } }, primaryKeys: ["id"],
	} } } } });
	try {
		const objects = await call("GET", `/ontology/typemapping/getGothamObjectTypes/${ontology}`);
		expect(objects.gothamObjectTypesAvailable.some((type: { objectTypeRid: string }) => type.objectTypeRid === rid)).toBe(true);
		const properties = await call("GET", `/ontology/typemapping/getGothamPropertyTypes/${ontology}`);
		expect(properties.gothamPropertyTypesAvailable2.some((type: { sharedPropertyTypeModification: { gothamMapping: { uri: string } } }) => type.sharedPropertyTypeModification.gothamMapping.uri === `gotham://property/${name}/id`)).toBe(true);
		const eligible = await call("PUT", "/ontology/typemapping/checkTranslationEligibility", { ontologyRid: ontology, objectTypeUris: [uri] });
		expect(eligible.eligible).toBe(true);
	} finally {
		await modifyOntology({ objectTypes: { [rid]: { type: "delete", rid } } });
	}
	const statuses = await call("PUT", `/ontology/typemapping/loadGothamTypeInstallationStatuses/${ontology}`, { objectTypeUris: [uri] });
	expect(statuses.objectTypeStatuses[uri].status.type).toBe("notFound");
	const eligible = await call("PUT", "/ontology/typemapping/checkTranslationEligibility", { ontologyRid: ontology, objectTypeUris: [uri] });
	expect(eligible.eligible).toBe(false);
});
