import { kvGet } from "../db";
import { requireWrite } from "../lib/access";
import { invalidArgument, resourceNotFound } from "../lib/conjure";
import { byRid, schemaOf } from "../lib/store";
import { json, type Service } from "../router";
import { bootstrapTimeSeriesPipeline } from "./eddie";

const suffix = "/bootstrap-pipeline/time-series-backing-object";
const handle: Service["handle"] = async ({method, body}) => {
 if (method !== "POST") return undefined;
 const input = await body();
 const fields = ["syncRid", "datasetRid", "seriesIdColumn", "valueColumn", "timeColumn", "newObjectTypeName", "newObjectTypeId", "ontologyRid"];
 if (!input || !fields.every(field => typeof input[field] === "string" && input[field].length > 0)) return invalidArgument();
 if (byRid(input.datasetRid)?.type !== "dataset") return resourceNotFound("PipelineBootstrap:DatasetNotFound");
 await requireWrite(input.datasetRid);
 const syncs = (await kvGet<{syncs?: Record<string, unknown>}>("time-series-sync", "state"))?.syncs ?? {};
 if (!syncs[input.syncRid]) return resourceNotFound("PipelineBootstrap:SyncNotFound");
 const schema = schemaOf(input.datasetRid)?.fields ?? [];
 if (![input.seriesIdColumn, input.valueColumn, input.timeColumn].every(name => schema.some(field => field.name === name))) return invalidArgument("PipelineBootstrap:ColumnNotFound");
 return json(await bootstrapTimeSeriesPipeline(input));
};
export default {name: "ai-fde-pipeline-bootstrap", prefix: `/ai-fde/api${suffix}`, handle} satisfies Service;
export const eddiePipelineBootstrap = {name: "eddie-pipeline-bootstrap", prefix: `/eddie/api${suffix}`, handle} satisfies Service;
