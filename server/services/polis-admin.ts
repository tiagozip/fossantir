import { conflict, invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { listCredentials } from "../lib/credentials";
import { currentUser } from "../lib/current-user";
import { polisDocuments, polisScope, polisSecretsScope } from "../lib/polis-config";
import { json, type Service } from "../router";

export default {
 name: "polis-admin",
 prefix: "/ai-fde/api/admin/appconfig",
 async handle({ path, method, body }) {
  if (method !== "PUT" || !["/ai-fde/api/admin/appconfig/export", "/ai-fde/api/admin/appconfig/secrets/export"].includes(path)) return undefined;
  if (!currentUser().isAdmin) return permissionDenied();
  const input = await body();
  if (typeof input?.organization !== "string" || !input.organization) return invalidArgument();
  const documents = await polisDocuments(input.organization);
  const document = documents.find((entry) => entry.documentId === "ri.appconfig..polis.config");
  if (!document) return resourceNotFound("ApplicationConfig:DocumentNotFound");
  const { documentId, revision } = document;
  if (path.endsWith("/secrets/export")) {
   if (String(input.expectedDocumentVersion) !== String(revision.version)) return conflict("ApplicationConfig:VersionMismatch");
   const secrets = listCredentials<string>(polisSecretsScope(input.organization)).map(({ id, value }) => ({ name: id, value }));
   return json({ secrets });
  }
  return json({ payload: { documentId, content: revision.content, metadata: { locator: { documentId, scopeId: polisScope(input.organization), version: revision.version }, permissions: ["READ", "WRITE", "CREATE", "MANAGE_SECURITY"] } }, warnings: [] });
 }
} satisfies Service;
