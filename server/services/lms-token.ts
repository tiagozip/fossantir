import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";
import { issueShortLivedToken } from "./multipass";

export default {
 name: "lms-token",
 prefix: "/ai-fde/api/lms-token",
 handle: async ({ path, method, body }) => {
  if (path !== "/ai-fde/api/lms-token" || method !== "POST") return;
  const input = await body();
  if (typeof input?.name !== "string" || !input.name.trim()) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument", parameters: { field: "name" } }, 400);
  const token = await issueShortLivedToken(input.name.trim(), 3600, currentUser().id, "language-model-service");
  return json(token.accessToken);
 },
} satisfies Service;
