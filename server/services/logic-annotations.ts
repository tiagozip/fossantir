import { isDeepStrictEqual } from "node:util";
import { currentUser } from "../lib/current-user";
import { persistentMap } from "../lib/persistent-state";
import { json, type Service } from "../router";

 type Block = { stackTrace: unknown; header?: string; summary?: string };
 type Summary = { logicExecutionAnnotation: { executionId: string; header?: string; summary?: string }; logicBlockAnnotations: Block[] };
 const { map, save } = await persistentMap<string, Summary>("logic", "execution-annotations");
 const invalid = () => json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
 const annotationKey = (id: string) => JSON.stringify([currentUser().id, id]);
 const prefix = "/ai-fde/api/annotations";

 export default {
  name: "logic-annotations",
  prefix,
  handle: async ({ method, path, body }) => {
   if (method !== "PUT") return;
   if (path === `${prefix}/list`) {
    const request = await body();
    if (!Array.isArray(request?.executionIds) || !request.executionIds.every((id: unknown) => typeof id === "string")) return invalid();
    const executionSummaries = [...new Set<string>(request.executionIds)].flatMap((id) => {
     const summary = map.get(annotationKey(id));
     return summary ? [summary] : [];
    });
    return json({ executionSummaries });
   }
   if (path !== `${prefix}/upsert`) return;
   const input = await body();
   if (!Array.isArray(input?.requests)) return invalid();
   const requests: (Summary["logicExecutionAnnotation"] & { blockAnnotations?: Block[] })[] = input.requests;
   if (!requests.every((request) => typeof request?.executionId === "string" && request.executionId.length > 0 && (request.blockAnnotations === undefined || (Array.isArray(request.blockAnnotations) && request.blockAnnotations.every((block) => block?.stackTrace != null))))) return invalid();
   for (const { blockAnnotations, ...annotation } of requests) {
    const key = annotationKey(annotation.executionId);
    const old = map.get(key);
    const blocks = [...(old?.logicBlockAnnotations ?? [])];
    for (const block of blockAnnotations ?? []) {
     const index = blocks.findIndex((entry) => isDeepStrictEqual(entry.stackTrace, block.stackTrace));
     if (index < 0) blocks.push(block);
     else blocks[index] = { ...blocks[index], ...block };
    }
    map.set(key, { logicExecutionAnnotation: { ...old?.logicExecutionAnnotation, ...annotation }, logicBlockAnnotations: blocks });
   }
   await save();
   return json({});
  },
 } satisfies Service;
