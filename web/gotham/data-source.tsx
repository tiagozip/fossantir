import { Button, Menu, MenuDivider, MenuItem, Popover, Spinner } from "@blueprintjs/core";
import { useState } from "react";

type Source = { objectTypeRid?: string; datasetRid?: string; datasetName?: string; datasetPath?: string };

let catalog: Promise<{ apiName: string; rid?: string; datasetRid?: string }[]> | undefined;

const loadCatalog = () => {
	catalog ??= fetch("/ontology-metadata/api/ontology/search/v0/objectTypes", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: "{}" })
		.then((response) => (response.ok ? response.json() : Promise.reject(new Error(String(response.status)))))
		.then((body) => (Array.isArray(body?.objectTypes) ? body.objectTypes : []))
		.catch((error) => {
			catalog = undefined;
			throw error;
		});
	return catalog;
};

const loadSource = async (apiName: string): Promise<Source> => {
	const entry = (await loadCatalog()).find((item) => item.apiName === apiName);
	if (!entry?.datasetRid) return { objectTypeRid: entry?.rid };
	const resource = await fetch(`/compass/api/resources/${encodeURIComponent(entry.datasetRid)}`, { credentials: "same-origin" })
		.then((response) => (response.ok ? response.json() : undefined))
		.catch(() => undefined);
	return { objectTypeRid: entry.rid, datasetRid: entry.datasetRid, datasetName: resource?.name, datasetPath: resource?.path };
};

export const ontologyHref = (apiName: string) => `/workspace/ontology/object-type/${encodeURIComponent(apiName)}/overview`;
export const datasetHref = (rid: string) => `/workspace/data-integration/dataset/preview/${encodeURIComponent(rid)}/master`;

export const DataSourceButton = ({ apiName, displayName, className }: { apiName: string; displayName: string; className?: string }) => {
	const [source, setSource] = useState<Source>();
	const [failed, setFailed] = useState(false);
	const load = () => {
		if (source) return;
		setFailed(false);
		loadSource(apiName).then(setSource, () => setFailed(true));
	};
	return (
		<Popover
			minimal
			placement="right-start"
			onOpening={load}
			content={
				<Menu aria-label={`Data source for ${displayName}`}>
					<MenuDivider title="Data source" />
					<MenuItem icon="cube" text={displayName} label={apiName} disabled />
					{!source && !failed && <MenuItem icon={<Spinner size={14} />} text="Loading data source" disabled />}
					{failed && <MenuItem icon="warning-sign" text="Could not load data source. Retry" shouldDismissPopover={false} onClick={load} />}
					{source && <MenuItem icon="database" text={source.datasetName ?? source.datasetRid ?? "No backing dataset"} label={source.datasetPath} disabled />}
					<MenuDivider />
					<MenuItem icon="edit" text="Edit in Ontology Manager" href={ontologyHref(apiName)} />
					{source?.datasetRid && <MenuItem icon="th" text="Open dataset" href={datasetHref(source.datasetRid)} />}
				</Menu>
			}
		>
			<Button variant="minimal" size="small" icon="database" className={className} aria-label={`Data source for ${displayName}`} title="Data source" />
		</Popover>
	);
};
