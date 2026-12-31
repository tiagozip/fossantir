import type { Obj, ObjectType } from "./api";
import { type EditableGeometry, objectGeometryOverlays, serializeObjectGeometry, validateObjectGeometry, validateObjectGeometryForCreate } from "./gaia-object-geometry";

export type GaiaActionParameter = { displayName?: string; dataType: { type: string }; required: boolean };
export type GaiaActionDefinition = {
	apiName: string;
	displayName: string;
	parameters: Record<string, GaiaActionParameter>;
	geometryParameter: string;
	objectParameter?: string;
	propertyParameters: Record<string, string>;
};
export type GaiaObjectAction = {
	objectType: ObjectType;
	geometryProperty: string;
	geometryType: "geopoint" | "geoshape";
	create: GaiaActionDefinition;
	modify?: GaiaActionDefinition;
};
export type GaiaObjectActionInput = { geometry: EditableGeometry; parameters: Record<string, unknown>; primaryKey?: string };
export type GaiaObjectActionValidation = {
	result: "VALID" | "INVALID";
	parameters: Record<string, { result: "VALID" | "INVALID"; required: boolean; evaluatedConstraints: unknown[] }>;
	submissionCriteria: { result: "VALID" | "INVALID"; configuredFailureMessage?: string }[];
};
type Edit = { type: "addObject" | "modifyObject" | "deleteObject"; primaryKey: string | number; objectType: string };
export type GaiaObjectActionResult = { object: Obj; validation: GaiaObjectActionValidation };
export class GaiaReadbackError extends Error {
	readonly committed = true;
	constructor(readonly edits: Edit[], readonly cause: unknown) {
		super("The action was applied, but its object could not be read back. Reload the layer; do not submit the action again.");
	}
}
export class GaiaActionValidationError extends Error {
	constructor(readonly validation: GaiaObjectActionValidation) { super("The action could not be applied. Check the required parameters and submission criteria."); }
}

const base = "/api/v2/ontologies/fossantir";
const request = async <T>(path: string, init?: RequestInit): Promise<T> => {
	const response = await fetch(path, { ...init, credentials: "same-origin", headers: { "content-type": "application/json", ...init?.headers } });
	const value = await response.json();
	if (!response.ok) throw new Error(value?.parameters?.problems?.join("; ") ?? value?.parameters?.message ?? `${response.status} ${value?.errorName ?? path}`);
	return value as T;
};
type MetadataAction = Omit<GaiaActionDefinition, "geometryParameter"> & { operations: { type: string; objectTypeApiName: string }[] };
type FullObject = { objectType: ObjectType; implementsInterfaces2?: Record<string, { properties?: Record<string, string> }> };
type Interface = { apiName: string; displayName: string; implementedByObjectTypes: string[]; properties: Record<string, { dataType: { type: string } }> };
type Metadata = { objectTypes: Record<string, FullObject>; actionTypes: Record<string, MetadataAction>; interfaceTypes: Record<string, Interface> };

const definition = (action: MetadataAction, property: string, geometryType: string): GaiaActionDefinition | undefined => {
	const geometryParameter = action.propertyParameters?.[property];
	if (!geometryParameter || action.parameters[geometryParameter]?.dataType.type !== geometryType) return;
	return { apiName: action.apiName, displayName: action.displayName, parameters: action.parameters, geometryParameter, objectParameter: action.objectParameter, propertyParameters: action.propertyParameters };
};

export const discoverGaiaObjectActions = async (signal?: AbortSignal): Promise<GaiaObjectAction[]> => {
	const metadata = await request<Metadata>(`${base}/fullMetadata?gaiaDiscovery=true`, { signal });
	const result: GaiaObjectAction[] = [];
	for (const { objectType, implementsInterfaces2 } of Object.values(metadata.objectTypes)) {
		for (const [property, { dataType }] of Object.entries(objectType.properties)) {
			const geometryType = dataType.type;
			if (geometryType !== "geopoint" && geometryType !== "geoshape") continue;
			const compatible = Object.values(metadata.interfaceTypes).some((item) => {
				const names = [item.apiName, item.displayName].map((name) => name.toLowerCase().replace(/[^a-z]/g, ""));
				if (!names.some((name) => [ `creatable${geometryType}`, `gaia${geometryType}creatable` ].includes(name)) || !item.implementedByObjectTypes.includes(objectType.apiName)) return false;
				const implementation = implementsInterfaces2?.[item.apiName];
				return implementation && Object.values(implementation.properties ?? {}).includes(property);
			});
			if (!compatible) continue;
			const candidates = Object.values(metadata.actionTypes).filter((action) => action.operations.length === 1 && action.operations[0].objectTypeApiName === objectType.apiName);
			const creates = candidates.filter((action) => action.operations[0].type === "createObject");
			const modifies = candidates.filter((action) => action.operations[0].type === "modifyObject");
			for (const action of creates) {
				const create = definition(action, property, geometryType);
				if (!create) continue;
				const modify = modifies.map((item) => definition(item, property, geometryType)).find((item) => item?.objectParameter);
				result.push({ objectType, geometryProperty: property, geometryType, create, ...(modify ? { modify } : {}) });
			}
		}
	}
	return result;
};

const invocation = (action: GaiaObjectAction, input: GaiaObjectActionInput) => {
	const editing = input.primaryKey !== undefined;
	const selected = editing ? action.modify : action.create;
	if (!selected) throw new Error("No compatible modify action is available.");
	const problem = (editing ? validateObjectGeometry : validateObjectGeometryForCreate)(input.geometry);
	if (problem) throw new Error(problem);
	if ((input.geometry.kind === "point") !== (action.geometryType === "geopoint")) throw new Error("The geometry is incompatible with this object type.");
	if (editing && !selected.objectParameter) throw new Error("The modify action has no object parameter.");
	const parameters = { ...input.parameters, [selected.geometryParameter]: serializeObjectGeometry(input.geometry), ...(editing ? { [selected.objectParameter as string]: input.primaryKey } : {}) };
	return { selected, parameters };
};

export const validateGaiaObjectAction = async (action: GaiaObjectAction, input: GaiaObjectActionInput, signal?: AbortSignal): Promise<GaiaObjectActionValidation> => {
	const { selected, parameters } = invocation(action, input);
	return request(`${base}/actions/${encodeURIComponent(selected.apiName)}/validate`, { method: "POST", signal, body: JSON.stringify({ parameters }) });
};

export const applyGaiaObjectAction = async (action: GaiaObjectAction, input: GaiaObjectActionInput): Promise<GaiaObjectActionResult> => {
	const { selected, parameters } = invocation(action, input);
	const validation = await validateGaiaObjectAction(action, input);
	if (validation.result !== "VALID") throw new GaiaActionValidationError(validation);
	const applied = await request<{ validation: GaiaObjectActionValidation; edits: { edits: Edit[] } }>(`${base}/actions/${encodeURIComponent(selected.apiName)}/apply`, { method: "POST", body: JSON.stringify({ parameters, options: { returnEdits: "ALL" } }) });
	if (applied.validation.result !== "VALID") throw new GaiaActionValidationError(applied.validation);
	const edits = applied.edits?.edits ?? [];
	try {
		const wanted = input.primaryKey === undefined ? "addObject" : "modifyObject";
		const edit = edits.find((item) => item.type === wanted && item.objectType === action.objectType.apiName);
		if (!edit) throw new Error("The action did not return an object edit.");
		const object = await request<Obj>(`${base}/objects/${encodeURIComponent(edit.objectType)}/${encodeURIComponent(String(edit.primaryKey))}`);
		const actual = objectGeometryOverlays([object], [action.objectType]).find(item => item.property === action.geometryProperty)?.geometry;
		if (!actual || JSON.stringify(serializeObjectGeometry(actual)) !== JSON.stringify(serializeObjectGeometry(input.geometry))) throw new Error("The stored geometry does not match the applied geometry.");
		return { object, validation: applied.validation };
	} catch (error) { throw new GaiaReadbackError(edits, error); }
};
