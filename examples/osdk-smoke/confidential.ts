import { createClient } from "@osdk/client";
import { createConfidentialOauthClient } from "@osdk/oauth";

const baseUrl = process.env.FOSSANTIR_URL ?? "http://localhost:5173";
const clientId = process.env.FOSSANTIR_CLIENT_ID;
const clientSecret = process.env.FOSSANTIR_CLIENT_SECRET;
if (!clientId || !clientSecret)
	throw new Error("set FOSSANTIR_CLIENT_ID and FOSSANTIR_CLIENT_SECRET to a client with CLIENT_CREDENTIALS");

const auth = createConfidentialOauthClient(clientId, clientSecret, baseUrl);
const client = createClient(baseUrl, "ri.ontology.main.ontology.fossantir", auth);
const flights = { type: "object", apiName: "flights" } as never;

const page = await client(flights).fetchPage({ $pageSize: 3 });
const ids = (page.data as { $primaryKey: unknown }[]).map((flight) => flight.$primaryKey);
console.log(ids.length ? "ok  " : "FAIL", "client_credentials token lists flights", JSON.stringify(ids));
await auth.signOut();
console.log("ok   signed out");
if (!ids.length) process.exit(1);
