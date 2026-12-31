import { beforeAll, expect, test } from "bun:test";
import { migrate } from "../db";
import { currentUser } from "../lib/current-user";
import { dispatch, loadServices } from "../router";
import { addExecution } from "../services/_logic-execution-store";

await migrate();
beforeAll(async () => {
 await loadServices();
});
const call = async (path: string, input: unknown) => {
 const url = new URL(`http://localhost/eddie-logic-executor/api${path}`);
 const request = new Request(url, {
  method: "POST",
  headers: {"content-type": "application/json"},
  body: JSON.stringify(input),
 });
 const response = await dispatch(request, url, url.pathname);
 expect(response?.status).toBe(200);
 return response!.json();
};

test("telemetry orders and continues current-user execution pages with encoded function IDs", async () => {
 const logicRid = `ri.eddie.main.logic.${crypto.randomUUID()}`;
 const functionId = "review/order";
 const path = `/telemetry/get-executions-page-for-function-and-current-user/${logicRid}/${encodeURIComponent(functionId)}`;
 const older = {executionId: crypto.randomUUID(), logicRid, functionId, versionId: "v1", userId: currentUser().id, executionStartTimestamp: "2026-01-01T00:00:00.000Z", arguments: {}, debugMessages: []};
 const newer = {...older, executionId: crypto.randomUUID(), executionStartTimestamp: "2026-01-02T00:00:00.000Z"};
 addExecution(older);
 addExecution(newer);
 addExecution({...newer, executionId: crypto.randomUUID(), userId: "someone-else"});
 expect((await call(path, {pageSize: 1})).executions.map((e: {executionId: string}) => e.executionId)).toEqual([newer.executionId]);
 expect((await call(path, {startPoint: {executionId: newer.executionId}, pageSize: 1})).executions.map((e: {executionId: string}) => e.executionId)).toEqual([older.executionId]);
 expect((await call(path, {direction: "TIMESTAMP_ASCENDING", pageSize: 1})).executions.map((e: {executionId: string}) => e.executionId)).toEqual([older.executionId]);
 expect((await call(path, {startPoint: {type: "executionStartTimestamp", executionStartTimestamp: older.executionStartTimestamp}})).executions.map((e: {executionId: string}) => e.executionId)).toEqual([older.executionId]);
});

test("telemetry filters current user and reads recorded execution details", async () => {
 const logicRid = crypto.randomUUID();
 const executionId = crypto.randomUUID();
 const messages = [{content: "first"}, {content: "second"}];
 const execution = {executionId, logicRid, functionId: "review", versionId: "v1", userId: currentUser().id, executionStartTimestamp: "2026-01-01T00:00:00.000Z", arguments: {order: "tiny"}, debugMessages: messages};
 addExecution(execution);
 addExecution({...execution, executionId: crypto.randomUUID(), userId: "another-user"});
 const page = await call(`/telemetry/get-executions-page-for-function-and-current-user/${logicRid}/review`, {pageSize: 10});
 expect(page.executions.map((e: {executionId: string}) => e.executionId)).toEqual([executionId]);
 expect((await call(`/telemetry/get-executions-page-for-function-and-current-user/${logicRid}/review`, {startPoint: {executionId}})).executions).toEqual([]);
 expect((await call(`/telemetry/get-executions-page-for-function-and-current-user/${logicRid}/different-function`, {})).executions).toEqual([]);
 const details = await call("/telemetry/get-execution-details-batch", {executionIds: [executionId, "missing"]});
 expect((await call("/telemetry/get-execution-details-batch", {executionIds: ["missing"]})).executionDetails).toEqual({});
 expect(details.executionDetails).toEqual({[executionId]: {arguments: {order: "tiny"}, debugMessages: messages}});
 const metadata = await call("/telemetry/get-execution-metadata-batch", {executionIds: [executionId]});
 expect((await call("/telemetry/get-execution-metadata-batch", {executionIds: ["missing"]})).executionMetadata).toEqual({});
 expect(metadata.executionMetadata[executionId].logicRid).toBe(logicRid);
 expect(metadata.executionMetadata[executionId].versionId).toBe("v1");
 expect((await call(`/telemetry/get-debug-messages-page/${executionId}`, {pageSize: 1})).messages).toEqual([messages[0]]);
 expect((await call(`/telemetry/get-debug-messages-page/${executionId}`, {pageSize: 1, pageToken: "1"})).messages).toEqual([messages[1]]);
});
