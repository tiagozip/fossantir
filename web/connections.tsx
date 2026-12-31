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
} from "@blueprintjs/core";
import { useState } from "react";
import {
	api,
	Failure,
	Loading,
	mountApp,
	Page,
	toast,
	useLoad,
} from "./shared";
import { SaasSources } from "./saas-sources";
import { Sources } from "./sources";

type Type = "clickhouse" | "postgres" | "sqlite" | "duckdb" | "files";
type Connection = {
	rid: string;
	name: string;
	type: Type;
	config: Record<string, string>;
	secretRef: string | null;
	datasets: number;
};
type Folder = { rid: string; name: string; path: string };
type Table = { schema: string; name: string; kind: string };
type Field = { name: string; type: string; nullable: boolean };

const base = "/fossantir/api/connections";
const types: Type[] = ["clickhouse", "postgres", "sqlite", "duckdb", "files"];

const fieldsFor: Record<
	Type,
	{ key: string; label: string; placeholder: string; help?: string }[]
> = {
	clickhouse: [
		{ key: "url", label: "Url", placeholder: "http://host:8123" },
		{ key: "user", label: "User", placeholder: "default" },
		{ key: "database", label: "Database", placeholder: "optional" },
	],
	postgres: [
		{
			key: "url",
			label: "Url",
			placeholder: "postgres://user@host:5432/db",
			help: "Put the password in the secret reference, not in the url.",
		},
	],
	sqlite: [
		{ key: "path", label: "File path", placeholder: "/data/example.sqlite" },
	],
	duckdb: [
		{
			key: "path",
			label: "File path",
			placeholder: "/data/example.duckdb",
			help: "Leave empty for an in-memory database.",
		},
	],
	files: [{ key: "root", label: "Root directory", placeholder: "/data/files" }],
};

const usesSecret = (type: Type) => type === "clickhouse" || type === "postgres";

const describe = (connection: Connection) =>
	connection.config.url ??
	connection.config.path ??
	connection.config.root ??
	"in memory";

const ConnectionDialog = ({
	existing,
	onClose,
	onSaved,
}: {
	existing?: Connection;
	onClose: () => void;
	onSaved: () => void;
}) => {
	const [type, setType] = useState<Type>(existing?.type ?? "postgres");
	const [name, setName] = useState(existing?.name ?? "");
	const [config, setConfig] = useState<Record<string, string>>(
		existing?.config ?? {},
	);
	const [secret, setSecret] = useState(existing?.secretRef ?? "");
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);

	const save = async () => {
		setBusy(true);
		setError("");
		try {
			const payload = { name, config, secretRef: secret };
			if (existing)
				await api(`${base}/${encodeURIComponent(existing.rid)}`, {
					method: "PUT",
					body: payload,
				});
			else await api(base, { method: "POST", body: { ...payload, type } });
			toast(existing ? "Connection updated" : "Connection created");
			onSaved();
		} catch (e) {
			setError((e as Error).message);
			setBusy(false);
		}
	};

	return (
		<Dialog
			isOpen
			onClose={onClose}
			title={existing ? `Edit ${existing.name}` : "New connection"}
			icon="database"
		>
			<DialogBody>
				{error && (
					<Callout intent="danger" style={{ marginBottom: 12 }}>
						{error}
					</Callout>
				)}
				<FormGroup label="Type">
					<HTMLSelect
						fill
						value={type}
						disabled={Boolean(existing)}
						onChange={(e) => {
							setType(e.target.value as Type);
							setConfig({});
						}}
						options={types}
					/>
				</FormGroup>
				<FormGroup label="Name">
					<InputGroup
						value={name}
						onChange={(e) => setName(e.target.value)}
						placeholder="warehouse"
					/>
				</FormGroup>
				{fieldsFor[type].map((field) => (
					<FormGroup
						key={field.key}
						label={field.label}
						helperText={field.help}
					>
						<InputGroup
							value={config[field.key] ?? ""}
							placeholder={field.placeholder}
							onChange={(e) =>
								setConfig({ ...config, [field.key]: e.target.value })
							}
						/>
					</FormGroup>
				))}
				{usesSecret(type) && (
					<FormGroup
						label="Secret reference"
						helperText="Reference only: env:NAME, file:name or pass://vault/item/field. The secret itself is never stored here."
					>
						<InputGroup
							value={secret}
							placeholder="env:WAREHOUSE_PASSWORD"
							onChange={(e) => setSecret(e.target.value)}
						/>
					</FormGroup>
				)}
			</DialogBody>
			<DialogFooter
				actions={
					<>
						<Button text="Cancel" onClick={onClose} />
						<Button
							intent="primary"
							text={existing ? "Save" : "Create"}
							loading={busy}
							disabled={!existing && !name.trim()}
							onClick={save}
						/>
					</>
				}
			/>
		</Dialog>
	);
};

const Browser = ({
	connection,
	onRegistered,
}: {
	connection: Connection;
	onRegistered: () => void;
}) => {
	const rid = encodeURIComponent(connection.rid);
	const schemas = useLoad(
		() => api<string[]>(`${base}/${rid}/schemas`),
		connection.rid,
	);
	const folders = useLoad(() => api<Folder[]>(`${base}/folders`));
	const [schema, setSchema] = useState<string>();
	const active = schema ?? schemas.data?.[0] ?? "";
	const tables = useLoad(
		() =>
			schemas.data
				? api<Table[]>(
						`${base}/${rid}/tables?schema=${encodeURIComponent(active)}`,
					)
				: Promise.resolve([]),
		`${connection.rid}|${active}|${schemas.data?.length ?? -1}`,
	);
	const [picked, setPicked] = useState<string[]>([]);
	const [parent, setParent] = useState("");
	const [columns, setColumns] = useState<{ table: string; fields: Field[] }>();
	const [busy, setBusy] = useState(false);
	const target = parent || folders.data?.[0]?.rid || "";

	const register = async () => {
		setBusy(true);
		try {
			const created = await api<unknown[]>(`${base}/${rid}/register`, {
				method: "POST",
				body: { parent: target, tables: picked.map((table) => ({ table })) },
			});
			toast(
				`Registered ${created.length} dataset${created.length === 1 ? "" : "s"}`,
			);
			setPicked([]);
			onRegistered();
		} catch (e) {
			toast((e as Error).message, "danger");
		}
		setBusy(false);
	};

	const inspect = async (table: string) => {
		try {
			setColumns({
				table,
				fields: await api<Field[]>(
					`${base}/${rid}/columns?table=${encodeURIComponent(table)}`,
				),
			});
		} catch (e) {
			toast((e as Error).message, "danger");
		}
	};

	if (schemas.error) return <Failure message={schemas.error} />;
	if (schemas.loading && !schemas.data) return <Loading />;
	return (
		<div>
			<div
				className="fossantir-row fossantir-pad"
				style={{ borderBottom: "1px solid var(--fa-line)" }}
			>
				{connection.type !== "files" && (
					<HTMLSelect
						value={active}
						onChange={(e) => setSchema(e.target.value)}
						options={schemas.data ?? []}
					/>
				)}
				<span className="fossantir-muted" style={{ flex: 1 }}>
					{tables.data?.length ?? 0} tables
				</span>
				<span className="fossantir-muted">Register into</span>
				<HTMLSelect
					value={target}
					onChange={(e) => setParent(e.target.value)}
					options={(folders.data ?? []).map((f) => ({
						value: f.rid,
						label: f.path,
					}))}
				/>
				<Button
					intent="primary"
					icon="add"
					text={`Register ${picked.length || ""}`.trim()}
					disabled={!picked.length || !target}
					loading={busy}
					onClick={register}
				/>
			</div>
			{tables.error && <Failure message={tables.error} />}
			{tables.loading && <Loading />}
			{!tables.loading && !tables.error && (
				<div className="fossantir-scroll">
					<HTMLTable compact style={{ width: "100%" }}>
						<tbody>
							{(tables.data ?? []).map((table) => {
								const id =
									table.schema === "files"
										? table.name
										: `${table.schema}.${table.name}`;
								return (
									<tr key={id}>
										<td style={{ width: 32 }}>
											<Checkbox
												style={{ margin: 0 }}
												checked={picked.includes(id)}
												onChange={() =>
													setPicked(
														picked.includes(id)
															? picked.filter((p) => p !== id)
															: [...picked, id],
													)
												}
											/>
										</td>
										<td>{table.name}</td>
										<td className="fossantir-muted">{table.kind}</td>
										<td style={{ width: 40 }}>
											<Button
												minimal
												small
												icon="th"
												title="Show columns"
												onClick={() => inspect(id)}
											/>
										</td>
									</tr>
								);
							})}
						</tbody>
					</HTMLTable>
				</div>
			)}
			<Dialog
				isOpen={Boolean(columns)}
				onClose={() => setColumns(undefined)}
				title={columns?.table}
				icon="th"
			>
				<DialogBody>
					<HTMLTable compact striped style={{ width: "100%" }}>
						<thead>
							<tr>
								<th>Column</th>
								<th>Type</th>
								<th>Nullable</th>
							</tr>
						</thead>
						<tbody>
							{columns?.fields.map((field) => (
								<tr key={field.name}>
									<td>{field.name}</td>
									<td className="fossantir-mono">{field.type}</td>
									<td>{field.nullable ? "yes" : "no"}</td>
								</tr>
							))}
						</tbody>
					</HTMLTable>
				</DialogBody>
			</Dialog>
		</div>
	);
};

const App = () => {
	const list = useLoad(() => api<Connection[]>(base));
	const [editing, setEditing] = useState<Connection | "new">();
	const [selected, setSelected] = useState<string>();
	const [results, setResults] = useState<
		Record<string, { ok: boolean; text: string }>
	>({});
	const current = list.data?.find((c) => c.rid === selected);

	const test = async (connection: Connection) => {
		const result = await api<{
			ok: boolean;
			version?: string;
			error?: string;
			ms: number;
		}>(`${base}/${encodeURIComponent(connection.rid)}/test`, {
			method: "POST",
			body: {},
		});
		setResults({
			...results,
			[connection.rid]: {
				ok: result.ok,
				text: result.ok
					? `${result.version} in ${result.ms} ms`
					: (result.error ?? "failed"),
			},
		});
	};

	const remove = async (connection: Connection) => {
		if (!confirm(`Delete the connection ${connection.name}?`)) return;
		try {
			await api(`${base}/${encodeURIComponent(connection.rid)}`, {
				method: "DELETE",
			});
			toast("Connection deleted");
			if (selected === connection.rid) setSelected(undefined);
			list.reload();
		} catch (e) {
			toast((e as Error).message, "danger");
		}
	};

	return (
		<Page
			title="Connections"
			icon="data-connection"
			actions={
				<Button
					intent="primary"
					icon="add"
					text="New connection"
					onClick={() => setEditing("new")}
				/>
			}
		>
			{list.error && <Failure message={list.error} />}
			{list.loading && !list.data && <Loading />}
			{list.data?.length === 0 && (
				<div className="fossantir-card">
					<NonIdealState
						icon="data-connection"
						title="No connections yet"
						description="Connect ClickHouse, Postgres, SQLite, DuckDB or a folder of files, then register tables as datasets."
						action={
							<Button
								intent="primary"
								text="New connection"
								onClick={() => setEditing("new")}
							/>
						}
					/>
				</div>
			)}
			{Boolean(list.data?.length) && (
				<div className="fossantir-card">
					<HTMLTable style={{ width: "100%" }}>
						<thead>
							<tr>
								<th>Name</th>
								<th>Type</th>
								<th>Location</th>
								<th>Datasets</th>
								<th>Status</th>
								<th style={{ width: 180 }} />
							</tr>
						</thead>
						<tbody>
							{list.data?.map((connection) => (
								<tr
									key={connection.rid}
									style={
										connection.rid === selected
											? { background: "var(--fa-accent-bg)" }
											: undefined
									}
								>
									<td>{connection.name}</td>
									<td>
										<Tag minimal>{connection.type}</Tag>
									</td>
									<td className="fossantir-mono">{describe(connection)}</td>
									<td>{connection.datasets}</td>
									<td>
										{results[connection.rid] ? (
											<Tag
												minimal
												intent={
													results[connection.rid].ok ? "success" : "danger"
												}
												title={results[connection.rid].text}
											>
												{results[connection.rid].ok
													? results[connection.rid].text
													: "Failed"}
											</Tag>
										) : (
											<span className="fossantir-muted">Not tested</span>
										)}
									</td>
									<td>
										<Button
											minimal
											small
											icon="th-list"
											title="Browse tables"
											onClick={() => setSelected(connection.rid)}
										/>
										<Button
											minimal
											small
											icon="play"
											title="Test"
											onClick={() => test(connection)}
										/>
										<Button
											minimal
											small
											icon="edit"
											title="Edit"
											onClick={() => setEditing(connection)}
										/>
										<Button
											minimal
											small
											icon="trash"
											intent="danger"
											title="Delete"
											onClick={() => remove(connection)}
										/>
									</td>
								</tr>
							))}
						</tbody>
					</HTMLTable>
				</div>
			)}
			{current && (
				<div className="fossantir-card" style={{ marginTop: 20 }}>
					<div
						className="fossantir-pad"
						style={{
							borderBottom: "1px solid var(--fa-line)",
							fontWeight: 600,
						}}
					>
						Tables in {current.name}
					</div>
					<Browser connection={current} onRegistered={list.reload} />
				</div>
			)}
			<SaasSources />
			<Sources />
			{editing && (
				<ConnectionDialog
					existing={editing === "new" ? undefined : editing}
					onClose={() => setEditing(undefined)}
					onSaved={() => {
						setEditing(undefined);
						list.reload();
					}}
				/>
			)}
		</Page>
	);
};

mountApp(App);
