import { expect, test } from "bun:test";
import { kvGet, migrate } from "../db";
import { currentUser } from "../lib/current-user";
import { resources } from "../lib/store";
import logReceiver from "../services/log-receiver";
import redaction from "../services/log-redaction-configuration";
import type { Ctx } from "../router";

await migrate();
const call = async (method: string, path: string, payload: unknown = {}) => {
 const url = new URL(`http://localhost/foundry-telemetry-service/api${path}`);
 const response = await redaction.handle({method, path: url.pathname, url, req: new Request(url, {method}), body: async () => payload} as Ctx);
 expect(response?.status).toBe(200);
 return response?.json();
};

test("log redaction enablement persists project, resource, and trace attribution", async () => {
 const orgRid = "ri.multipass..organization.redaction";
 const projectRid = "ri.compass.main.folder.redaction-project";
 const owningRid = "ri.eddie.main.pipeline.redaction";
 const secondRid = "ri.eddie.main.pipeline.redaction-2";
 await call("POST", `/redaction/enablement/project/${projectRid}`, {organizationRid: orgRid, areUnredactedLogsEnabled: true, markings: ["m1"]});
 expect((await call("PUT", "/redaction/enablement/project", {projectRids: [projectRid]})).projects[projectRid].areUnredactedLogsEnabled).toBe(true);
 expect((await call("PUT", `/redaction/enablement/projects-enabled-for-org/${orgRid}`, {})).projectRids).toContain(projectRid);

 await call("POST", `/redaction/enablement/resource/${owningRid}`, {type: "enable", enable: {markings: ["m1"]}});
 await call("POST", "/redaction/enablement/batch/resources", {overrides: {[secondRid]: {type: "disable", disable: {}}}});
 expect(await kvGet("log-redaction-configuration", `resource:${secondRid}`)).toMatchObject({override: {type: "disable"}});
 expect((await call("PUT", "/redaction/enablement/resources", {owningRids: [owningRid, secondRid]})).resources[owningRid].areUnredactedLogsEnabled).toBe(true);
 expect((await call("PUT", "/redaction/enablement/resources/v2", {owningRids: [secondRid]})).resources[secondRid].areUnredactedLogsEnabled).toBe(false);

 await call("POST", "/redaction/enablement/batch/resources/update-project-attribution", {resources: [owningRid]});
 expect((await call("PUT", "/redaction/enablement/resources/v3", {owningRids: [owningRid]})).resources[owningRid]).toMatchObject({override: {type: "clear"}, areUnredactedLogsEnabled: false});

 const timestamp = new Date().toISOString();
 const project = {rid: `${projectRid}-${crypto.randomUUID()}`, name: "redaction project", type: "compass-project" as const, parent: null, createdBy: currentUser().id, createdAt: timestamp, updatedAt: timestamp};
 const child = {...project, rid: `${owningRid}-${crypto.randomUUID()}`, type: "logic" as const, parent: project.rid};
 resources.push(project, child);
 await call("POST", `/redaction/enablement/project/${project.rid}`, {organizationRid: orgRid, areUnredactedLogsEnabled: true});
 await call("POST", `/redaction/enablement/resource/${child.rid}`, {type: "disable", disable: {}});
 expect((await call("PUT", "/redaction/enablement/resources/v2", {owningRids: [child.rid]})).resources[child.rid].areUnredactedLogsEnabled).toBe(false);
 await call("POST", "/redaction/enablement/batch/resources/update-project-attribution", {resources: [child.rid]});
 expect(await kvGet("log-redaction-configuration", `resource:${child.rid}`)).toMatchObject({attributedProjectRid: project.rid, override: null});
 expect((await call("PUT", "/redaction/enablement/resources/v3", {owningRids: [child.rid]})).resources[child.rid]).toMatchObject({projectRid: project.rid, areUnredactedLogsEnabled: true});
 await call("POST", `/redaction/enablement/project/${project.rid}`, {organizationRid: orgRid, areUnredactedLogsEnabled: false});
 expect((await call("PUT", `/redaction/enablement/projects-enabled-for-org/${orgRid}`)).projectRids).not.toContain(project.rid);

 const logUrl = new URL("http://localhost/log-receiver/api/logs");
 await logReceiver.handle({method: "POST", path: logUrl.pathname, url: logUrl, req: new Request(logUrl, {method: "POST"}), body: async () => ({logs: [{producingRid: secondRid, traceOwningRid: owningRid, content: "trace"}]})} as Ctx);
 expect((await call("PUT", "/redaction/enablement/trace-owning-rids-for-producing-rids", {producingRids: [secondRid]})).traceOwningRids[secondRid]).toEqual([owningRid]);
});
