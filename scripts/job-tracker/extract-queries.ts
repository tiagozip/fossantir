import { resolve } from "node:path";

const root = resolve(import.meta.dir, "../..");
const text = await Bun.file(`${root}/bundles/frontend/f89b798076e04b0bf035e3f62426ebfca1cd7e2df306f7173b5839ae6afe0b08.js`).text();

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const fragmentRef = /\.\.\.([A-Za-z_][A-Za-z_0-9]*)/g;

const defs = new Map<string, string>();
for (const [, body] of text.matchAll(/def:"((?:[^"\\]|\\.)*)"/g)) {
  const definition = JSON.parse(`"${body}"`) as string;
  if (!/^(query|fragment|mutation) /.test(definition)) continue;
  defs.set(definition.trim().split(/\s+/)[1].split("(")[0], definition);
}

const names = [
  "OverviewPageQuery",
  "JobTypeFilterQuery",
  "PrincipalQuery",
  "PrincipalsQuery",
  "BuildOverviewActionQuery",
  "NewBuildsQuery",
  "RefreshBuildQuery",
  "JobReportQuery",
  "JobDetailBuildQuery",
  "BuildReportPermissionsQuery",
  "OutputListQuery",
  "JobSpecQuery",
  "GetBuildRetentionSettingsQuery",
  "ReportGraphTooltipQuery",
  "OptimizationBannerQuery",
  "SparkJobSpecQuery",
  "UseCodeAndActionQuery",
  "LightweightJobReportQuery",
  "IncrementalStatusPillQuery",
  "DatasetSyncOutputsQuery",
  "ObjectTypeDatasetSourceQuery",
  "PinnedLabelQuery",
  "ObjectTypeSearch",
  "RecentObjectTypes",
  "LoadPreview",
  "LoadPreviewOnBranch",
  "ObjectTypeLinkPreview",
  "SelectedObjectTypeRidQuery",
  "SelectedObjectTypeRidQueryBranched",
  "GetAllOntologiesQuery",
  "GetObjectTypeGroupsQuery",
];

const queries: Record<string, string> = {};
for (const name of names) {
  const selected = new Map<string, string>([[name, defs.get(name) ?? ""]]);
  const pending = [name];
  while (pending.length) {
    for (const [, fragment] of selected.get(pending.pop() ?? "")?.matchAll(fragmentRef) ?? []) {
      if (selected.has(fragment) || !defs.has(fragment)) continue;
      selected.set(fragment, defs.get(fragment) ?? "");
      pending.push(fragment);
    }
  }
  const position = text.indexOf(`def:"query ${name}`);
  const value = /hash:("[a-f0-9]{64}"|[\w$]+)/.exec(text.slice(position))?.[1] ?? "";
  const hashes = [...text.slice(0, position).matchAll(new RegExp(`\\b${escapeRegExp(value)}="([a-f0-9]{64})"`, "g"))];
  const queryHash = value.startsWith('"') ? value.replaceAll('"', "") : hashes.at(-1)?.[1] ?? "";
  queries[`${queryHash}:${name}`] = [...selected.values()].join("\n");
}

const json = JSON.stringify(queries, null, 2).replace(/[\u0080-￿]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);
await Bun.write(`${root}/server/data/job-tracker-queries.json`, `${json}\n`);
