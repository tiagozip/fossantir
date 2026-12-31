import { json, type Service } from "../router";
import { suggestObjectSet } from "./object-set-service";

const prefix = "/ai-fde/api/suggest";

export default {
 name: "object-set-suggest",
 prefix,
 handle: async ({ path, method, body }) => {
  if (path !== prefix || method !== "PUT") return undefined;
  return json({ suggestions: await suggestObjectSet(await body()) });
 },
} satisfies Service;
