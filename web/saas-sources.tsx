import {
	Button,
	Callout,
	Dialog,
	DialogBody,
	DialogFooter,
	FormGroup,
	HTMLSelect,
	HTMLTable,
	InputGroup,
	NonIdealState,
	Tag,
} from "@blueprintjs/core";
import { useMemo, useState } from "react";
import { api, Failure, Loading, toast, useLoad } from "./shared";

type SourceInfo = {
	id: string;
	name: string;
	description: string;
	category: string;
	streams: string[];
	authModes: string[];
	defaultAuth: string;
};
type KindField = { key: string; label: string; required: boolean; secret?: boolean };
type Kind = { id: string; configFields: KindField[] };
type ConnectorRow = {
	id: string;
	name: string;
	kind: string;
	status: string;
	datasetRid: string | null;
	lastSync: string | null;
	lastError: string | null;
	rowCount: number;
};
type Preview = {
	columns: { name: string; type: string }[];
	rows: Record<string, unknown>[];
};

const saas = "/fossantir/api/connectors/saas";
const connectors = "/fossantir/api/connectors";
const refPattern = /^(env:|file:|pass:\/\/|cred:)/;
const structural = new Set(["stream", "authType", "syncMode"]);

const statusIntent = (status: string) => {
	if (status === "synced") return "success";
	if (status === "error") return "danger";
	return "none";
};

const SourceDialog = ({
	sources,
	kinds,
	onClose,
	onCreated,
}: {
	sources: SourceInfo[];
	kinds: Kind[];
	onClose: () => void;
	onCreated: () => void;
}) => {
	const [filter, setFilter] = useState("");
	const [sourceId, setSourceId] = useState(sources[0]?.id ?? "");
	const [name, setName] = useState("");
	const [config, setConfig] = useState<Record<string, string>>({});
	const [error, setError] = useState("");
	const [busy, setBusy] = useState("");
	const [outcome, setOutcome] = useState("");
	const [preview, setPreview] = useState<Preview>();

	const source = sources.find((s) => s.id === sourceId);
	const fields = (kinds.find((k) => k.id === sourceId)?.configFields ?? []).filter(
		(f) => !structural.has(f.key),
	);
	const shown = useMemo(
		() =>
			sources.filter((s) =>
				`${s.name} ${s.category}`.toLowerCase().includes(filter.toLowerCase()),
			),
		[sources, filter],
	);

	const choose = (id: string) => {
		setSourceId(id);
		setConfig({});
		setError("");
		setOutcome("");
		setPreview(undefined);
	};

	const set = (key: string, value: string) => setConfig({ ...config, [key]: value });

	const prepared = async () => {
		const next = { ...config };
		for (const field of fields) {
			const value = next[field.key]?.trim();
			if (!field.secret || !value || refPattern.test(value)) continue;
			const stored = await api<{ secretRef: string }>(`${connectors}/credentials`, {
				method: "POST",
				body: { secret: value },
			});
			next[field.key] = stored.secretRef;
		}
		for (const key of Object.keys(next)) if (!next[key]?.trim()) delete next[key];
		setConfig(next);
		return next;
	};

	const run = async (action: "test" | "preview" | "create") => {
		setBusy(action);
		setError("");
		setOutcome("");
		try {
			const ready = await prepared();
			if (action === "create") {
				await api(connectors, {
					method: "POST",
					body: { name, kind: sourceId, config: ready },
				});
				toast("Source created");
				onCreated();
				return;
			}
			if (action === "test") {
				const result = await api<{ ok: boolean; error?: string; ms: number }>(
					`${saas}/sources/${encodeURIComponent(sourceId)}/test`,
					{ method: "POST", body: { config: ready } },
				);
				if (!result.ok) setError(result.error ?? "The test failed");
				else setOutcome(`Connected in ${result.ms} ms`);
				return;
			}
			setPreview(
				await api<Preview>(
					`${saas}/sources/${encodeURIComponent(sourceId)}/preview`,
					{ method: "POST", body: { config: ready } },
				),
			);
		} catch (e) {
			setError((e as Error).message);
		} finally {
			setBusy("");
		}
	};

	return (
		<Dialog isOpen onClose={onClose} title="New source" icon="cloud-download" style={{ width: 760 }}>
			<DialogBody>
				{error && (
					<Callout intent="danger" style={{ marginBottom: 12 }}>
						{error}
					</Callout>
				)}
				{outcome && (
					<Callout intent="success" style={{ marginBottom: 12 }}>
						{outcome}
					</Callout>
				)}
				<FormGroup label="Find a source">
					<InputGroup
						leftIcon="search"
						value={filter}
						placeholder="Search by name or category"
						onChange={(e) => setFilter(e.target.value)}
					/>
				</FormGroup>
				<FormGroup label="Source">
					<HTMLSelect
						fill
						value={sourceId}
						onChange={(e) => choose(e.target.value)}
						options={shown.map((s) => ({
							value: s.id,
							label: `${s.name} (${s.category})`,
						}))}
					/>
				</FormGroup>
				{source && (
					<p className="fossantir-muted" style={{ marginTop: -6 }}>
						{source.description}
					</p>
				)}
				<FormGroup label="Name">
					<InputGroup
						value={name}
						placeholder="crm contacts"
						onChange={(e) => setName(e.target.value)}
					/>
				</FormGroup>
				{source && source.streams.length > 1 && (
					<FormGroup label="Stream">
						<HTMLSelect
							fill
							value={config.stream ?? source.streams[0]}
							onChange={(e) => set("stream", e.target.value)}
							options={source.streams}
						/>
					</FormGroup>
				)}
				{source && source.authModes.length > 1 && (
					<FormGroup label="Authentication">
						<HTMLSelect
							fill
							value={config.authType ?? source.defaultAuth}
							onChange={(e) => set("authType", e.target.value)}
							options={source.authModes}
						/>
					</FormGroup>
				)}
				<FormGroup label="Sync mode">
					<HTMLSelect
						fill
						value={config.syncMode ?? "full"}
						onChange={(e) => set("syncMode", e.target.value)}
						options={["full", "incremental"]}
					/>
				</FormGroup>
				{fields.map((field) => (
					<FormGroup
						key={`${sourceId}-${field.key}`}
						label={field.label}
						labelInfo={field.required ? "(required)" : undefined}
						helperText={
							field.secret
								? "Stored as an encrypted credential. A reference such as env:NAME or pass://vault/item/field also works."
								: undefined
						}
					>
						<InputGroup
							type={field.secret && !refPattern.test(config[field.key] ?? "") ? "password" : "text"}
							value={config[field.key] ?? ""}
							onChange={(e) => set(field.key, e.target.value)}
						/>
					</FormGroup>
				))}
				{preview && (
					<div className="fossantir-card fossantir-scroll" style={{ maxHeight: 240, marginTop: 12 }}>
						<HTMLTable compact striped style={{ width: "100%" }}>
							<thead>
								<tr>
									{preview.columns.map((c) => (
										<th key={c.name}>{c.name}</th>
									))}
								</tr>
							</thead>
							<tbody>
								{preview.rows.map((row, i) => (
									<tr key={`${i}-${String(row[preview.columns[0]?.name])}`}>
										{preview.columns.map((c) => (
											<td key={c.name}>{String(row[c.name] ?? "")}</td>
										))}
									</tr>
								))}
							</tbody>
						</HTMLTable>
						{preview.rows.length === 0 && (
							<NonIdealState title="No rows came back" />
						)}
					</div>
				)}
			</DialogBody>
			<DialogFooter
				actions={
					<>
						<Button text="Cancel" onClick={onClose} />
						<Button
							text="Test"
							icon="play"
							loading={busy === "test"}
							disabled={!source}
							onClick={() => run("test")}
						/>
						<Button
							text="Preview"
							icon="eye-open"
							loading={busy === "preview"}
							disabled={!source}
							onClick={() => run("preview")}
						/>
						<Button
							intent="primary"
							text="Create"
							loading={busy === "create"}
							disabled={!source || !name.trim()}
							onClick={() => run("create")}
						/>
					</>
				}
			/>
		</Dialog>
	);
};

export const SaasSources = () => {
	const sources = useLoad(() => api<SourceInfo[]>(`${saas}/sources`));
	const kinds = useLoad(() => api<Kind[]>(`${connectors}/kinds`));
	const list = useLoad(() => api<ConnectorRow[]>(connectors));
	const [creating, setCreating] = useState(false);
	const [syncing, setSyncing] = useState("");

	const ids = new Set(sources.data?.map((s) => s.id));
	const mine = list.data?.filter((c) => ids.has(c.kind)) ?? [];

	const sync = async (connector: ConnectorRow) => {
		setSyncing(connector.id);
		try {
			const result = await api<{ result: { rowCount: number; datasetRid: string } }>(
				`${connectors}/${encodeURIComponent(connector.id)}/sync`,
				{ method: "POST", body: {} },
			);
			toast(`Synced ${result.result.rowCount} rows into ${result.result.datasetRid}`);
		} catch (e) {
			toast((e as Error).message, "danger");
		}
		setSyncing("");
		list.reload();
	};

	const remove = async (connector: ConnectorRow) => {
		if (!confirm(`Delete the source ${connector.name}?`)) return;
		try {
			await api(`${connectors}/${encodeURIComponent(connector.id)}`, { method: "DELETE" });
			toast("Source deleted");
			list.reload();
		} catch (e) {
			toast((e as Error).message, "danger");
		}
	};

	if (sources.error) return <Failure message={sources.error} />;
	if (sources.loading && !sources.data) return <Loading />;

	return (
		<div id="saas-sources" style={{ marginTop: 28 }}>
			<div className="fossantir-row" style={{ marginBottom: 12 }}>
				<h2 style={{ margin: 0, fontSize: 15, flex: 1 }}>Sources</h2>
				<span className="fossantir-muted">{sources.data?.length ?? 0} available</span>
				<Button
					intent="primary"
					icon="add"
					text="New source"
					onClick={() => setCreating(true)}
				/>
			</div>
			{list.error && <Failure message={list.error} />}
			{!list.error && mine.length === 0 && !list.loading && (
				<div className="fossantir-card">
					<NonIdealState
						icon="cloud-download"
						title="No sources yet"
						description="Pull data from a SaaS api into a dataset. Pick a source, test it, preview the rows and sync."
					/>
				</div>
			)}
			{mine.length > 0 && (
				<div className="fossantir-card">
					<HTMLTable style={{ width: "100%" }}>
						<thead>
							<tr>
								<th>Name</th>
								<th>Source</th>
								<th>Status</th>
								<th>Rows</th>
								<th>Dataset</th>
								<th style={{ width: 110 }} />
							</tr>
						</thead>
						<tbody>
							{mine.map((c) => (
								<tr key={c.id}>
									<td>{c.name}</td>
									<td>
										<Tag minimal>{sources.data?.find((s) => s.id === c.kind)?.name ?? c.kind}</Tag>
									</td>
									<td>
										<Tag minimal intent={statusIntent(c.status)} title={c.lastError ?? undefined}>
											{c.status}
										</Tag>
									</td>
									<td>{c.rowCount}</td>
									<td className="fossantir-mono">{c.datasetRid ?? ""}</td>
									<td>
										<Button
											minimal
											small
											icon="refresh"
											title="Sync to a dataset"
											loading={syncing === c.id}
											onClick={() => sync(c)}
										/>
										<Button
											minimal
											small
											icon="trash"
											intent="danger"
											title="Delete"
											onClick={() => remove(c)}
										/>
									</td>
								</tr>
							))}
						</tbody>
					</HTMLTable>
				</div>
			)}
			{creating && sources.data && kinds.data && (
				<SourceDialog
					sources={sources.data}
					kinds={kinds.data}
					onClose={() => setCreating(false)}
					onCreated={() => {
						setCreating(false);
						list.reload();
					}}
				/>
			)}
		</div>
	);
};
