import { expect, test } from "bun:test";
import { authenticate } from "../lib/auth";
import { asCurrent, createUser, getToken, sha256 } from "../lib/accounts";
import { userContext } from "../lib/current-user";
import service from "../services/lms-token";

const call = async (value: unknown) => {
 const url = new URL("http://localhost/ai-fde/api/lms-token");
 const response = await service.handle({ req: new Request(url, { method: "POST" }), url, path: url.pathname, method: "POST", body: async () => value });
 if (!response) throw new Error("lms-token unhandled");
 return response;
};

test("creates independent short-lived, named bearer tokens recognized by authentication", async () => {
 const owner = await createUser({ username: `lms-${crypto.randomUUID()}` });
 await userContext.run(asCurrent(owner), async () => {
 expect((await call({ name: "" })).status).toBe(400);
 const first = await call({ name: "model one" });
 expect(first.status).toBe(200);
 const token = await first.json();
 expect(typeof token).toBe("string");
 const claim = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());
 expect(claim.exp - claim.iat).toBe(3600);
 const auth = await authenticate(new Request("http://localhost/ai-fde/api", { headers: { authorization: `Bearer ${token}` } }));
 expect(auth.kind).toBe("token");
 if (auth.kind !== "token") throw new Error("token was not accepted");
 const saved = await getToken(auth.tokenId);
 expect(saved?.userId).toBe(owner.id);
 expect(saved?.name).toBe("model one");
 expect(saved?.hash).toBe(sha256(token));
 expect(await (await call({ name: "model two" })).json()).not.toBe(token);
 });
});
