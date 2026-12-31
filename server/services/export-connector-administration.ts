import { kvGet, kvSet } from "../db";
import { getKind, listKinds } from "../lib/connectors";
import { append, flushDocuments, latest, readDocuments, scopesForDocument } from "../lib/app-config-store";
import { getCredential, putCredential } from "../lib/credentials";
import { refuseCrossSite } from "../lib/cross-site";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";

type Doc = Record<string, any>;
const prefix = "/ai-fde/api/connector-administration/v1";
const connectorId = (id: string) => `fossantir.${id}`;
const kindId = (id: string) => id.startsWith("fossantir.") ? id.slice("fossantir.".length) : id;
const configName = "externalsystemconnector-controlpanel";
const documentId = "ri.appconfig..externalsystemconnector-controlpanel.config";
const credentialScope = (namespaceRid: string) => `export-connector:${namespaceRid}`;

const svc: Service = {
	name: "export-connector-administration",
	prefix,
	handle: async ({ req, path, method, body }) => {
		const rest = path.slice(prefix.length);
		if (rest.startsWith("/admin/") && !currentUser().isAdmin) return json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, 403);
		if (method === "GET" && rest === "/connectors/construct-connector-instance-id") {
			const refused = refuseCrossSite(req);
			if (refused) return refused;
			const sequence = Number((await kvGet<{ value: number }>("export-connector-administration", "instance-sequence"))?.value ?? 0) + 1;
			await kvSet("export-connector-administration", "instance-sequence", { value: sequence });
			return json(`ri.export-connector.main.instance.${sequence}-${crypto.randomUUID()}`);
		}
		if (method === "GET" && rest === "/admin/connectors/configurable") {
			const documents = await readDocuments();
			const configured = scopesForDocument(configName, documentId, documents).flatMap((scope) => Object.values((latest(documents, configName, scope, documentId)?.content as Doc)?.connectors ?? {}) as Doc[]);
			const availableConnectors = listKinds().map((kind) => ({
				connectorId: connectorId(kind.id),
				connectorName: kind.name,
				description: kind.description,
				configuredInstanceCount: configured.filter((item) => item.exportConnectorId === connectorId(kind.id)).length,
				inputs: Object.fromEntries(kind.configFields.map((field) => [field.key, field.label])),
				configurationFields: kind.configFields,
			}));
			return json({ availableConnectors });
		}
		const validate = rest.match(/^\/connectors\/validate-custom-configuration\/([^/]+)$/);
		if (method === "POST" && validate) {
			const request = await body() as Doc;
			const kind = getKind(kindId(decodeURIComponent(validate[1])));
			let config: Doc | undefined;
			try { config = typeof request.serializedConfiguration === "string" ? JSON.parse(request.serializedConfiguration) : request.configuration ?? request.customConfiguration; } catch {}
			const errors: Array<{ field: string; message: string }> = [];
			if (!kind) errors.push({ field: "exportConnectorId", message: "Unknown export connector" });
			if (!config || typeof config !== "object" || Array.isArray(config)) errors.push({ field: "serializedConfiguration", message: "Configuration must be a JSON object" });
			for (const field of kind?.configFields ?? []) if (field.required && (config?.[field.key] == null || config[field.key] === "")) errors.push({ field: field.key, message: `${field.label} is required` });
			await kvSet("export-connector-administration", `validation:${request.exportConnectorInstanceId ?? request.connectorInstanceId ?? crypto.randomUUID()}`, { exportConnectorId: decodeURIComponent(validate[1]), valid: errors.length === 0, errors });
			return json(errors.length ? { status: "FAILURE", errors } : { status: "SUCCESS", errors: [] });
		}
		if (method === "POST" && rest === "/admin/migration/export-config") {
			const request = await body() as Doc;
			const documents = await readDocuments();
			const requested = Array.isArray(request.namespaceRids) ? request.namespaceRids.map(String) : scopesForDocument(configName, documentId, documents).map((scope) => scope.slice("namespace:".length));
			const connectorIds = Array.isArray(request.connectorIds) ? new Set(request.connectorIds.map(String)) : new Set<string>();
			const namespaces = requested.map((namespaceRid) => {
				const stored = { namespaceRid, controlPanelConfig: (latest(documents, configName, `namespace:${namespaceRid}`, documentId)?.content as Doc) ?? { connectors: {} }, secrets: getCredential(credentialScope(namespaceRid), "secrets") ?? {} };
				if (!connectorIds.size) return stored;
				const connectors = stored.controlPanelConfig?.connectors ?? {};
				return { ...stored, controlPanelConfig: { ...stored.controlPanelConfig, connectors: Object.fromEntries(Object.entries(connectors).filter(([id]) => connectorIds.has(id))) } };
			});
			return json({ namespaces });
		}
		if (method === "POST" && rest === "/admin/migration/import-config") {
			const request = await body() as Doc;
			const results = [];
			for (const raw of Array.isArray(request.namespaces) ? request.namespaces : []) {
				if (!raw || typeof raw.namespaceRid !== "string" || !raw.controlPanelConfig || typeof raw.controlPanelConfig !== "object") {
					results.push({ namespaceRid: String(raw?.namespaceRid ?? ""), status: "FAILED", message: "Invalid namespace configuration" });
					continue;
				}
				append(configName, `namespace:${raw.namespaceRid}`, documentId, { content: raw.controlPanelConfig, author: currentUser().id, timestamp: new Date().toISOString(), message: "connector migration" });
				await flushDocuments();
				await putCredential(credentialScope(raw.namespaceRid), "secrets", raw.secrets ?? {});
				results.push({ namespaceRid: raw.namespaceRid, status: "SUCCESS" });
			}
			return json({ results });
		}
		return undefined;
	},
};

export default svc;
