import {
	Button,
	Callout,
	Checkbox,
	Dialog,
	DialogBody,
	DialogFooter,
	FormGroup,
	HTMLSelect,
	HTMLTable,
	InputGroup,
	NonIdealState,
	Tag,
	TextArea,
} from "@blueprintjs/core";
import { useState } from "react";
import { api, Failure, Loading, toast, useLoad } from "./shared";

type FieldSpec = {
	key: string;
	label: string;
	required: boolean;
	secret?: boolean;
	type?: "string" | "number" | "boolean" | "select" | "json" | "text";
	options?: string[];
	default?: string | number | boolean;
	help?: string;
};

type Kind = {
	id: string;
	name: string;
	description: string;
	category: string | null;
	capabilities: string[];
	configFields: FieldSpec[];
};

type Source = {
	id: string;
	name: string;
	kind: string;
	status: string;
	datasetRid: string | null;
	lastSync: string | null;
	lastError: string | null;
	rowCount: number;
};

type Entry = {
	name: string;
	path: string;
	kind: "table" | "view" | "collection" | "file" | "directory";
	size?: number;
};

type Column = { name: string; type: string; nullable: boolean };

type Config = Record<string, string | boolean>;

const base = "/fossantir/api/connectors";
const family = `${base}/family`;

const categoryLabels: Record<string, string> = {
	database: "Databases",
	warehouse: "Warehouses",
	document: "Document stores",
	"object-store": "Object storage",
	"file-transfer": "File transfer",
	files: "Files",
};

const targetKey = (kind: Kind) =>
	["table", "collection", "path"].find((key) =>
		kind.configFields.some((f) => f.key === key),
	);

const cleanConfig = (kind: Kind, config: Config) => {
	const out: Record<string, unknown> = {};
	for (const field of kind.configFields) {
		const value = config[field.key];
		if (value === undefined || value === "") continue;
		if (field.type === "number") out[field.key] = Number(value);
		else if (field.type === "json" && typeof value === "string") {
			try {
				out[field.key] = JSON.parse(value);
			} catch {
				out[field.key] = value;
			}
		} else out[field.key] = value;
	}
	return out;
};

const FieldInput = ({
	field,
	value,
	onChange,
}: {
	field: FieldSpec;
	value: string | boolean | undefined;
	onChange: (value: string | boolean) => void;
}) => {
	const [pending, setPending] = useState("");
	const [storing, setStoring] = useState(false);

	const store = async () => {
		setStoring(true);
		try {
			const result = await api<{ secretRef: string }>(`${base}/credentials`, {
				method: "POST",
				body: { secret: pending },
			});
			onChange(result.secretRef);
			setPending("");
			toast("Secret stored");
		} catch (e) {
			toast((e as Error).message, "danger");
		}
		setStoring(false);
	};

	if (field.type === "boolean")
		return (
			<Checkbox
				checked={
					value === undefined
						? field.default === true
						: value === true || value === "true"
				}
				label={field.label}
				onChange={(e) => onChange(e.currentTarget.checked)}
			/>
		);
	return (
		<FormGroup
			label={`${field.label}${field.required ? " *" : ""}`}
			helperText={
				field.secret
					? (field.help ??
						"Reference only: env:NAME, file:name, pass://vault/item/field or cred:connector/id.")
					: field.help
			}
		>
			{field.type === "select" ? (
				<HTMLSelect
					fill
					value={String(value ?? field.default ?? "")}
					onChange={(e) => onChange(e.target.value)}
					options={["", ...(field.options ?? [])]}
				/>
			) : field.type === "text" || field.type === "json" ? (
				<TextArea
					fill
					rows={3}
					value={String(value ?? "")}
					onChange={(e) => onChange(e.target.value)}
				/>
			) : (
				<InputGroup
					value={String(value ?? "")}
					placeholder={
						field.secret
							? "env:NAME"
							: field.default !== undefined
								? String(field.default)
								: ""
					}
					onChange={(e) => onChange(e.target.value)}
				/>
			)}
			{field.secret && (
				<div className="fossantir-row" style={{ marginTop: 6 }}>
					<InputGroup
						type="password"
						value={pending}
						placeholder="Or paste the secret to store it encrypted"
						onChange={(e) => setPending(e.target.value)}
						style={{ flex: 1 }}
					/>
					<Button
						text="Store"
						small
						disabled={!pending}
						loading={storing}
						onClick={store}
					/>
				</div>
			)}
		</FormGroup>
	);
};

const SourceDialog = ({
	kinds,
	onClose,
	onSaved,
}: {
	kinds: Kind[];
	onClose: () => void;
	onSaved: () => void;
}) => {
	const [kindId, setKindId] = useState(kinds[0]?.id ?? "");
	const kind = kinds.find((k) => k.id === kindId) as Kind;
	const [name, setName] = useState("");
	const [config, setConfig] = useState<Config>({});
	const [error, setError] = useState("");
	const [note, setNote] = useState<{ ok: boolean; text: string }>();
	const [browse, setBrowse] = useState<{ path: string; entries: Entry[] }>();
	const [columns, setColumns] = useState<Column[]>();
	const [busy, setBusy] = useState("");

	const call = async <T,>(action: string, extra: Record<string, unknown> = {}) =>
		api<T>(`${family}/${kind.id}/${action}`, {
			method: "POST",
			body: { config: cleanConfig(kind, config), ...extra },
		});

	const run = async (label: string, work: () => Promise<void>) => {
		setBusy(label);
		setError("");
		try {
			await work();
		} catch (e) {
			setError((e as Error).message);
		}
		setBusy("");
	};

	const test = () =>
		run("test", async () => {
			const result = await call<{ ok: boolean; detail?: string; ms: number }>(
				"test",
			);
			setNote({
				ok: result.ok,
				text: result.ok
					? `Connected in ${result.ms} ms`
					: (result.detail ?? "Failed"),
			});
		});

	const open = (path: string) =>
		run("browse", async () => {
			const result = await call<{ entries: Entry[] }>("explore", { path });
			setBrowse({ path, entries: result.entries });
			setColumns(undefined);
			if (path && targetKey(kind) === "path") setConfig({ ...config, path });
		});

	const pick = (entry: Entry) => {
		if (entry.kind === "directory") return open(entry.path);
		const key = targetKey(kind);
		if (key) setConfig({ ...config, [key]: entry.path });
		return run("infer", async () => {
			const result = await call<{ columns: Column[] }>("infer", {
				target: { [key ?? "path"]: entry.path },
			});
			setColumns(result.columns);
		});
	};

	const save = () =>
		run("save", async () => {
			await api(base, {
				method: "POST",
				body: { name, kind: kind.id, config: cleanConfig(kind, config) },
			});
			toast("Source created");
			onSaved();
		});

	const groups = Object.entries(
		kinds.reduce<Record<string, Kind[]>>((acc, k) => {
			const key = k.category ?? "other";
			acc[key] = [...(acc[key] ?? []), k];
			return acc;
		}, {}),
	);

	return (
		<Dialog isOpen onClose={onClose} title="New source" icon="data-connection" style={{ width: 640 }}>
			<DialogBody>
				{error && (
					<Callout intent="danger" style={{ marginBottom: 12 }}>
						{error}
					</Callout>
				)}
				<FormGroup label="Source type" helperText={kind?.description}>
					<HTMLSelect
						fill
						value={kindId}
						onChange={(e) => {
							setKindId(e.target.value);
							setConfig({});
							setBrowse(undefined);
							setColumns(undefined);
							setNote(undefined);
						}}
					>
						{groups.map(([group, list]) => (
							<optgroup key={group} label={categoryLabels[group] ?? group}>
								{list.map((k) => (
									<option key={k.id} value={k.id}>
										{k.name}
									</option>
								))}
							</optgroup>
						))}
					</HTMLSelect>
				</FormGroup>
				<FormGroup label="Name *">
					<InputGroup value={name} onChange={(e) => setName(e.target.value)} />
				</FormGroup>
				{kind?.configFields.map((field) => (
					<FieldInput
						key={`${kind.id}:${field.key}`}
						field={field}
						value={config[field.key]}
						onChange={(value) => setConfig({ ...config, [field.key]: value })}
					/>
				))}
				<div className="fossantir-row" style={{ gap: 8 }}>
					<Button icon="play" text="Test" loading={busy === "test"} onClick={test} />
					<Button icon="folder-open" text="Browse" loading={busy === "browse"} onClick={() => open("")} />
					{note && (
						<Tag minimal intent={note.ok ? "success" : "danger"}>
							{note.text}
						</Tag>
					)}
				</div>
				{browse && (
					<div className="fossantir-card" style={{ marginTop: 12, maxHeight: 220, overflow: "auto" }}>
						<div className="fossantir-pad fossantir-mono">/{browse.path}</div>
						<HTMLTable compact interactive style={{ width: "100%" }}>
							<tbody>
								{browse.path && (
									<tr onClick={() => open(browse.path.split("/").slice(0, -1).join("/"))}>
										<td colSpan={3}>..</td>
									</tr>
								)}
								{browse.entries.map((entry) => (
									<tr key={entry.path} onClick={() => pick(entry)}>
										<td>{entry.name}</td>
										<td className="fossantir-muted">{entry.kind}</td>
										<td className="fossantir-muted">{entry.size ?? ""}</td>
									</tr>
								))}
							</tbody>
						</HTMLTable>
					</div>
				)}
				{columns && (
					<HTMLTable compact striped style={{ width: "100%", marginTop: 12 }}>
						<thead>
							<tr>
								<th>Column</th>
								<th>Type</th>
								<th>Nullable</th>
							</tr>
						</thead>
						<tbody>
							{columns.map((c) => (
								<tr key={c.name}>
									<td>{c.name}</td>
									<td className="fossantir-mono">{c.type}</td>
									<td>{c.nullable ? "yes" : "no"}</td>
								</tr>
							))}
						</tbody>
					</HTMLTable>
				)}
			</DialogBody>
			<DialogFooter
				actions={
					<>
						<Button text="Cancel" onClick={onClose} />
						<Button
							intent="primary"
							text="Create"
							loading={busy === "save"}
							disabled={!name.trim()}
							onClick={save}
						/>
					</>
				}
			/>
		</Dialog>
	);
};

export const Sources = () => {
	const kinds = useLoad(() => api<Kind[]>(`${family}/kinds`));
	const sources = useLoad(() => api<Source[]>(base));
	const [creating, setCreating] = useState(false);
	const [busy, setBusy] = useState("");
	const [preview, setPreview] = useState<{
		title: string;
		columns: Column[];
		rows: Array<Record<string, unknown>>;
	}>();
	const kindName = (id: string) =>
		kinds.data?.find((k) => k.id === id)?.name ?? id;
	const familyIds = new Set(kinds.data?.map((k) => k.id));

	const act = async (source: Source, action: "test" | "preview" | "sync") => {
		setBusy(`${source.id}:${action}`);
		try {
			if (action === "sync") {
				const result = await api<{ result: { rowCount: number } }>(
					`${base}/${source.id}/sync`,
					{ method: "POST", body: {} },
				);
				toast(`Synced ${result.result.rowCount} rows`);
				sources.reload();
			} else if (action === "test") {
				const result = await api<{ ok: boolean; detail?: string }>(
					`${family}/connectors/${source.id}/test`,
					{ method: "POST", body: {} },
				);
				toast(
					result.ok ? "Connection works" : (result.detail ?? "Failed"),
					result.ok ? "success" : "danger",
				);
			} else {
				const result = await api<{
					columns: Column[];
					rows: Array<Record<string, unknown>>;
				}>(`${family}/connectors/${source.id}/preview`, {
					method: "POST",
					body: { limit: 20 },
				});
				setPreview({ title: source.name, ...result });
			}
		} catch (e) {
			toast((e as Error).message, "danger");
			sources.reload();
		}
		setBusy("");
	};

	const remove = async (source: Source) => {
		if (!confirm(`Delete the source ${source.name}?`)) return;
		try {
			await api(`${base}/${source.id}`, { method: "DELETE" });
			sources.reload();
		} catch (e) {
			toast((e as Error).message, "danger");
		}
	};

	return (
		<div style={{ marginTop: 28 }}>
			<div className="fossantir-row" style={{ marginBottom: 12 }}>
				<h2 style={{ flex: 1, margin: 0, fontSize: 18 }}>Sources</h2>
				<Button
					intent="primary"
					icon="add"
					text="New source"
					disabled={!kinds.data}
					onClick={() => setCreating(true)}
				/>
			</div>
			{sources.error && <Failure message={sources.error} />}
			{sources.loading && !sources.data && <Loading />}
			{sources.data?.length === 0 && (
				<div className="fossantir-card">
					<NonIdealState
						icon="database"
						title="No sources yet"
						description="Sync tables, files and collections from databases, warehouses, object stores, sftp and ftp into datasets."
					/>
				</div>
			)}
			{Boolean(sources.data?.length) && (
				<div className="fossantir-card">
					<HTMLTable style={{ width: "100%" }}>
						<thead>
							<tr>
								<th>Name</th>
								<th>Type</th>
								<th>Status</th>
								<th>Rows</th>
								<th>Last sync</th>
								<th style={{ width: 170 }} />
							</tr>
						</thead>
						<tbody>
							{sources.data?.map((source) => (
								<tr key={source.id}>
									<td>{source.name}</td>
									<td>
										<Tag minimal>{kindName(source.kind)}</Tag>
									</td>
									<td>
										<Tag
											minimal
											intent={
												source.status === "synced"
													? "success"
													: source.status === "error"
														? "danger"
														: "none"
											}
											title={source.lastError ?? undefined}
										>
											{source.status}
										</Tag>
									</td>
									<td>{source.rowCount}</td>
									<td className="fossantir-muted">{source.lastSync ?? ""}</td>
									<td>
										{familyIds.has(source.kind) && (
											<>
												<Button
													minimal
													small
													icon="play"
													title="Test"
													loading={busy === `${source.id}:test`}
													onClick={() => act(source, "test")}
												/>
												<Button
													minimal
													small
													icon="th"
													title="Preview"
													loading={busy === `${source.id}:preview`}
													onClick={() => act(source, "preview")}
												/>
											</>
										)}
										<Button
											minimal
											small
											icon="refresh"
											title="Sync"
											loading={busy === `${source.id}:sync`}
											onClick={() => act(source, "sync")}
										/>
										<Button
											minimal
											small
											icon="trash"
											intent="danger"
											title="Delete"
											onClick={() => remove(source)}
										/>
									</td>
								</tr>
							))}
						</tbody>
					</HTMLTable>
				</div>
			)}
			{creating && kinds.data && (
				<SourceDialog
					kinds={kinds.data}
					onClose={() => setCreating(false)}
					onSaved={() => {
						setCreating(false);
						sources.reload();
					}}
				/>
			)}
			<Dialog
				isOpen={Boolean(preview)}
				onClose={() => setPreview(undefined)}
				title={preview ? `Preview of ${preview.title}` : ""}
				icon="th"
				style={{ width: 720 }}
			>
				<DialogBody>
					<div className="fossantir-scroll">
						<HTMLTable compact striped style={{ width: "100%" }}>
							<thead>
								<tr>
									{preview?.columns.map((c) => (
										<th key={c.name}>
											{c.name}
											<span className="fossantir-muted"> {c.type}</span>
										</th>
									))}
								</tr>
							</thead>
							<tbody>
								{preview?.rows.map((row, i) => (
									<tr key={`${i}-${JSON.stringify(row).length}`}>
										{preview.columns.map((c) => (
											<td key={c.name}>{String(row[c.name] ?? "")}</td>
										))}
									</tr>
								))}
							</tbody>
						</HTMLTable>
					</div>
				</DialogBody>
			</Dialog>
		</div>
	);
};
