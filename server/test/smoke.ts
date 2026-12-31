import { readdirSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";
import { login, startServer } from "./auth-server";

const ADMIN_PASSWORD = crypto.randomUUID();
const server = await startServer("fossantir_smoke", {
  FOSSANTIR_ADMIN_USERNAME: "admin",
  FOSSANTIR_ADMIN_PASSWORD: ADMIN_PASSWORD,
}).catch((error: Error) => {
  console.error(`server did not start: ${error.message.slice(0, 2000)}`);
  process.exit(1);
});
const BASE = server.origin;
const session = await login(BASE, "admin", ADMIN_PASSWORD);
if (!session.response.ok) {
  await server.stop();
  console.error(`admin login failed with http ${session.response.status}`);
  process.exit(1);
}
const COOKIE = session.cookie;
const BASELINE = join(import.meta.dir, "smoke-baseline.json");
const UPDATE_BASELINE = process.argv.includes("--update-baseline");
const STRICT = process.argv.includes("--strict");
const SERVICES = join(import.meta.dir, "..", "services");

const FLIGHTS = "ri.foundry.main.dataset.flights";
const HOME = "ri.compass.main.folder.home";

type Status = "PASS" | "FAIL" | "SKIP";
type Row = { name: string; required: boolean; status: Status; detail: string };

const rows: Row[] = [];

const record = (name: string, required: boolean, status: Status, detail: string) => {
  rows.push({ name, required, status, detail });
};

const isStub = (value: unknown) =>
  value !== null && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === 0;

const probe = async (init: { path: string; method?: string; body?: unknown }) => {
  const res = await fetch(`${BASE}${init.path}`, {
    method: init.method ?? "GET",
    headers: {
      cookie: COOKIE,
      origin: BASE,
      ...(init.body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  }).catch((e: Error) => e);
  if (res instanceof Error) return { error: res.message } as const;
  const text = await res.text();
  return { status: res.status, type: res.headers.get("content-type") ?? "", text } as const;
};

const parseJson = (text: string) => {
  try {
    return { value: JSON.parse(text) as unknown };
  } catch {
    return undefined;
  }
};

const required = async (
  name: string,
  init: { path: string; method?: string; body?: unknown },
  check: (value: any, raw: string) => string | undefined,
  kind: "json" | "csv" = "json",
) => {
  const res = await probe(init);
  if ("error" in res) return record(name, true, "FAIL", res.error);
  if (res.status < 200 || res.status > 299) return record(name, true, "FAIL", `http ${res.status}`);
  if (kind === "csv") {
    const problem = check(undefined, res.text);
    return record(name, true, problem ? "FAIL" : "PASS", problem ?? `${res.text.length} bytes csv`);
  }
  const parsed = parseJson(res.text);
  if (!parsed) return record(name, true, "FAIL", "body is not json");
  if (isStub(parsed.value)) return record(name, true, "FAIL", "stub {} response");
  const problem = check(parsed.value, res.text);
  record(name, true, problem ? "FAIL" : "PASS", problem ?? `http ${res.status}`);
};

const optional = async (name: string, path: string) => {
  const res = await probe({ path });
  if ("error" in res) return record(name, false, "FAIL", res.error);
  if (res.status >= 500) return record(name, false, "FAIL", `http ${res.status}`);
  if (res.status < 200 || res.status > 299) return record(name, false, "SKIP", `http ${res.status}`);
  const parsed = parseJson(res.text);
  if (!parsed) return record(name, false, res.text.length > 0 ? "PASS" : "SKIP", `${res.type.split(";")[0] || "no type"}, ${res.text.length} bytes`);
  if (isStub(parsed.value)) return record(name, false, "SKIP", "stub {} response");
  record(name, false, "PASS", `http ${res.status}`);
};

const probePaths: Record<string, string> = {
  "/multipass/api": "/users/current",
  "/compass/api": "/folders/home/v2",
  "/foundry-catalog/api": `/catalog/datasets/${FLIGHTS}`,
  "/foundry-metadata/api": `/schemas/datasets/${FLIGHTS}/branches/master`,
  "/foundry-schema-inference/api": "/ping",
  "/foundry-data-proxy/api": "/dataproxy/ping",
  "/foundry-sql-server/api": "/sql-endpoint/v1/queries/info",
  "/fossantir/admin": "",
};

const discoverPrefixes = () => {
  const found: Array<{ file: string; prefix: string }> = [];
  for (const file of readdirSync(SERVICES)) {
    if (!file.endsWith(".ts") || file.startsWith("_") || file.endsWith(".test.ts")) continue;
    const source = readFileSync(join(SERVICES, file), "utf8");
    const match = source.match(/(?:const (?:prefix|PREFIX)\s*=\s*|prefix:\s*)"([^"]+)"/);
    if (match) found.push({ file: file.replace(/\.ts$/, ""), prefix: match[1] });
  }
  return found;
};

await required("multipass whoami", { path: "/multipass/api/users/current" }, (v) =>
  v.username === "admin" ? undefined : `username is ${v.username}`,
);

await required("compass home folder", { path: "/compass/api/folders/home/v2" }, (v) =>
  v.rid === HOME || v.resource?.rid === HOME ? undefined : `rid is ${v.rid ?? v.resource?.rid}`,
);

await required("compass home children", { path: `/compass/api/folders/${HOME}/children` }, (v) =>
  Array.isArray(v.values) && v.values.length > 0 ? undefined : "no children",
);

await required("catalog dataset flights", { path: `/foundry-catalog/api/catalog/datasets/${FLIGHTS}` }, (v) =>
  v.rid === FLIGHTS ? undefined : `rid is ${v.rid}`,
);

await required("catalog branches flights", { path: `/foundry-catalog/api/catalog/datasets/${FLIGHTS}/branches` }, (v) =>
  Array.isArray(v) && v.includes("master") ? undefined : "master branch missing",
);

await required("metadata schema flights", { path: `/foundry-metadata/api/schemas/datasets/${FLIGHTS}/branches/master` }, (v) => {
  const fields = v.schema?.fieldSchemaList;
  return Array.isArray(fields) && fields.length === 4 ? undefined : `fields: ${fields?.length ?? "none"}`;
});

await required(
  "data-proxy flights csv",
  { path: `/foundry-data-proxy/api/dataproxy/datasets/${FLIGHTS}/branches/master/csv?includeColumnNames=true` },
  (_, raw) => (raw.startsWith("flight_id,origin,dest,delay_min") ? undefined : `unexpected csv start: ${raw.slice(0, 40)}`),
  "csv",
);

await required(
  "sql-server select from flights",
  { path: "/foundry-sql-server/api/queries", method: "POST", body: { query: `SELECT * FROM \`${FLIGHTS}\`` } },
  (v) => {
    const rows = v.rows ?? v.sync?.rows;
    return Array.isArray(rows) && rows.length === 3 ? undefined : `rows: ${Array.isArray(rows) ? rows.length : "none"}`;
  },
);

const datasetSlice = new Set([
  "/multipass/api",
  "/compass/api",
  "/foundry-catalog/api",
  "/foundry-metadata/api",
  "/foundry-data-proxy/api",
  "/foundry-sql-server/api",
]);

for (const { file, prefix } of discoverPrefixes()) {
  if (datasetSlice.has(prefix)) continue;
  await optional(`service ${file}`, `${prefix}${probePaths[prefix] ?? ""}`);
}

await server.stop();

const baselineNames: string[] = UPDATE_BASELINE ? [] : JSON.parse(readFileSync(BASELINE, "utf8"));
for (const name of baselineNames) {
  const row = rows.find((r) => r.name === name);
  if (!row) {
    record(name, true, "FAIL", "baseline service no longer has a probe");
    continue;
  }
  if (row.status === "PASS") continue;
  row.required = true;
  row.status = "FAIL";
  row.detail = `regressed from PASS: ${row.detail}`;
}
if (STRICT)
  for (const row of rows)
    if (row.status === "SKIP") {
      row.required = true;
      row.status = "FAIL";
    }
if (UPDATE_BASELINE) {
  const passing = rows.filter((r) => !r.required && r.status === "PASS").map((r) => r.name).sort();
  writeFileSync(BASELINE, `${JSON.stringify(passing, null, 2)}\n`);
  console.log(`wrote ${passing.length} services to ${BASELINE}`);
}

const width = Math.max(...rows.map((r) => r.name.length));
console.log(`\n${"check".padEnd(width)}  req  result  detail`);
for (const r of rows) console.log(`${r.name.padEnd(width)}  ${r.required ? "yes" : "no "}  ${r.status}    ${r.detail}`);

const count = (s: Status) => rows.filter((r) => r.status === s).length;
const requiredFailures = rows.filter((r) => r.required && r.status === "FAIL").length;
console.log(`\npass ${count("PASS")}  fail ${count("FAIL")}  skip ${count("SKIP")}  required failures ${requiredFailures}`);

process.exit(requiredFailures > 0 ? 1 : 0);
