import { capToken } from './cap-token.cjs';
const origin = 'http://127.0.0.1:6409';
const password = 'workshoppass123';

const login = await fetch(`${origin}/login/password`, {
  method: 'POST',
  headers: { origin, 'content-type': 'application/json' },
  body: JSON.stringify({ capToken: await capToken(origin), username: 'admin', password }),
});
const cookie = login.headers.getSetCookie().find((value) => value.startsWith('FOSSANTIR_SESSION=')).split(';')[0];
const headers = { origin, 'content-type': 'application/json', cookie };

const post = async (path, body) => {
  const response = await fetch(`${origin}/carbon-server/api${path}`, { method: 'POST', headers, body: JSON.stringify(body ?? {}) });
  return { status: response.status, body: await response.json().catch(async () => await response.text()) };
};
const put = async (path, body) => {
  const response = await fetch(`${origin}/carbon-server/api${path}`, { method: 'PUT', headers, body: JSON.stringify(body ?? {}) });
  return { status: response.status, body: await response.json().catch(async () => await response.text()) };
};
const get = async (path) => {
  const response = await fetch(`${origin}/carbon-server/api${path}`, { method: 'GET', headers });
  return { status: response.status, body: await response.json().catch(async () => await response.text()) };
};

const created = await post('/modules/v2', { defaultName: 'api scope module', parentFolderRid: 'ri.compass.main.folder.proj-demo' });
const rid = created.body.module.rid;
const save = await put(`/modules/v4/${rid}`, { definition: created.body.module.definition, metadata: { ...created.body.module.metadata, title: { type: 'static', static: 'api scope module updated' } }, expectedVersion: created.body.module.metadata.version, branch: { type: 'rid', rid: 'ri.branch.main.test-1' } });
const branches = await get(`/modules/${rid}/branches`);
const branchRead = await post(`/modules/v2/${rid}/versions-latest`, { branch: { type: 'rid', rid: 'ri.branch.main.test-1' } });
const editors = await post(`/modules/editors/${rid}`, { branch: { type: 'rid', rid: 'ri.branch.main.test-1' } });
const scopes = await get(`/modules/${rid}/scopes/${branchRead.body.module.metadata.version}`);
const grant = await post(`/modules/${rid}/session-grant/${branchRead.body.module.metadata.version}`, { sessionName: 'scope-check' });
const refresh = await post(`/modules/${rid}/refresh-session/${grant.body.kioskModeSessionId}`, {});
const storeToken = await post(`/modules/${rid}/store-token/${grant.body.kioskModeSessionId}`, { token: 'abc' });
const revoke = await post(`/modules/revoke-session/${grant.body.kioskModeSessionId}`, {});
const refreshAfterRevoke = await post(`/modules/${rid}/refresh-session/${grant.body.kioskModeSessionId}`, {});
const bulkPreview = await post('/modules/bulk-update-preview', { moduleRids: [rid], functionUpdateStrategies: { 'ri.function-registry.main.function.fake': { type: 'latestVersion' } }, branch: { type: 'rid', rid: 'ri.branch.main.test-1' } });
const duplicate = await post(`/modules/duplicate/${rid}`, { destinationFolderRid: 'ri.compass.main.folder.proj-demo' });
const revert = await post(`/modules/v2/revert/${rid}`, { version: branchRead.body.module.metadata.version, sourceBranch: { type: 'rid', rid: 'ri.branch.main.test-1' }, targetBranch: { type: 'rid', rid: 'ri.branch.main.test-1' } });
const publish = await post('/modules/bulk-publish', { modulePublishStrategies: { [rid]: { type: 'targetVersion', targetVersion: '0.0.1' } } });

console.log(JSON.stringify({ created, save, branches, branchRead, editors, scopes, grant, refresh, storeToken, revoke, refreshAfterRevoke, bulkPreview, duplicate, revert, publish }, null, 2));
