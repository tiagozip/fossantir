type Json = Record<string, any>;
const failure = (type: string) => ({ type: "failure", failure: { type, [type]: {} } });

export const validateGeotimeSchema = (schema: Json) => {
	if (typeof schema.id !== "string" || !/^[\w.-]+$/.test(schema.id)) return failure("invalidSchemaName");
	const spec = schema.schema?.observationSpec;
	if (!spec || schema.schema.type !== "observationSpec") return failure("generic");
	if (spec.observationSpecId && spec.observationSpecId !== schema.id) return failure("schemaIdMismatch");
	if ((spec.staticFields != null && !Array.isArray(spec.staticFields)) || (spec.liveFields != null && !Array.isArray(spec.liveFields))) return failure("generic");
	const fields = [...(spec.staticFields ?? []), ...(spec.liveFields ?? [])];
	if (fields.length > 1000) return failure("tooManyFields");
	if (fields.some((field: Json) => !field || typeof field !== "object" || typeof field.name !== "string" || !/^[\w.-]+$/.test(field.name))) return failure("invalidFieldName");
	if (new Set(fields.map((field: Json) => field.name)).size !== fields.length) return failure("duplicateFieldNamesNotAllowed");
	return { type: "success", success: {} };
};

export const validateGeotimeIntegration = (integration: Json) => {
	const id = integration.id;
	if (!id || [id.sourceSystemId, id.collectionId, id.observationSpecId].some((value) => typeof value !== "string" || !value.trim())) return "integration id must contain sourceSystemId, collectionId and observationSpecId";
	if (typeof integration.name !== "string" || !integration.name.trim()) return "integration name is required";
	const days = integration.configuration?.retentionDays ?? integration.retentionDays;
	if (days !== undefined && (!Number.isFinite(days) || days < 0)) return "retentionDays must be nonnegative";
	return undefined;
};
