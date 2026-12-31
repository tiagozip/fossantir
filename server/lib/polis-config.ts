import { readDocuments, scopeKeyOf } from "./app-config-store";

export const polisScope = (organization: string) => ({ type: "organization", organization });
export const polisDocuments = async (organization: string) => {
 const stored = await readDocuments();
 const key = `appconfig-polis-config|${scopeKeyOf(polisScope(organization))}|`;
 return Object.entries(stored).filter(([id, revisions]) => id.startsWith(key) && revisions.length).map(([id, revisions]) => ({ documentId: id.slice(key.length), revision: revisions[0] }));
};
export const polisSecretsScope = (organization: string) => `polis-config:${organization}`;
