import {
	Alert,
	Button,
	Checkbox,
	Dialog,
	DialogBody,
	DialogFooter,
	FormGroup,
	HTMLSelect,
	HTMLTable,
	InputGroup,
	NonIdealState,
	Switch,
	Tag,
} from "@blueprintjs/core";
import { useEffect, useState } from "react";
import {
	api,
	Failure,
	Loading,
	mountApp,
	Page,
	toast,
	useLoad,
} from "./shared";

type ProviderType = "openai-compatible" | "anthropic";
type Provider = {
	id: string;
	name: string;
	type: ProviderType;
	baseUrl: string;
	hasKey: boolean;
	keyHint: string | null;
	models: string[];
};

const base = "/fossantir/api/ai-models";
const typeLabels: Record<ProviderType, string> = {
	"openai-compatible": "OpenAI compatible",
	anthropic: "Anthropic",
};
const defaults: Record<ProviderType, string> = {
	"openai-compatible": "https://api.openai.com/v1",
	anthropic: "https://api.anthropic.com",
};

const errorOf = (e: unknown) => (e as Error).message;

const ProviderDialog = ({
	provider,
	onClose,
	onDone,
}: {
	provider?: Provider;
	onClose: () => void;
	onDone: () => void;
}) => {
	const [name, setName] = useState(provider?.name ?? "");
	const [type, setType] = useState<ProviderType>(
		provider?.type ?? "openai-compatible",
	);
	const [baseUrl, setBaseUrl] = useState(
		provider?.baseUrl ?? defaults["openai-compatible"],
	);
	const [apiKey, setApiKey] = useState("");
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const changeType = (next: ProviderType) => {
		setType(next);
		if (!provider) setBaseUrl(defaults[next]);
	};
	const save = async () => {
		setBusy(true);
		setError("");
		try {
			if (provider)
				await api(`${base}/${encodeURIComponent(provider.id)}`, {
					method: "PUT",
					body: { name, type, baseUrl, ...(apiKey ? { apiKey } : {}) },
				});
			else
				await api(base, {
					method: "POST",
					body: { name, type, baseUrl, apiKey, models: [] },
				});
			toast(
				provider
					? "Provider saved"
					: "Provider added, now fetch or add its models",
			);
			onDone();
		} catch (e) {
			setError(errorOf(e));
			setBusy(false);
		}
	};
	return (
		<Dialog
			isOpen
			onClose={onClose}
			title={provider ? `Edit ${provider.name}` : "Add provider"}
			icon="data-connection"
		>
			<DialogBody>
				<FormGroup label="Name">
					<InputGroup
						value={name}
						onChange={(e) => setName(e.target.value)}
						autoFocus
					/>
				</FormGroup>
				<FormGroup label="Type">
					<HTMLSelect
						value={type}
						onChange={(e) => changeType(e.target.value as ProviderType)}
						options={Object.entries(typeLabels).map(([value, label]) => ({
							value,
							label,
						}))}
					/>
				</FormGroup>
				<FormGroup
					label="Base URL"
					helperText="OpenAI compatible servers such as OpenRouter, vLLM or Ollama take their /v1 base here."
				>
					<InputGroup
						className="fossantir-mono"
						value={baseUrl}
						onChange={(e) => setBaseUrl(e.target.value)}
					/>
				</FormGroup>
				<FormGroup
					label="API key"
					helperText={
						provider?.hasKey
							? `Stored as ${provider.keyHint}. Leave empty to keep it. Type env:NAME to read it from the server environment.`
							: "Stored in the database and never shown again. Type env:NAME to read it from the server environment. Leave empty for servers without auth."
					}
					intent={error ? "danger" : "none"}
				>
					<InputGroup
						type="password"
						value={apiKey}
						onChange={(e) => setApiKey(e.target.value)}
						placeholder={provider?.hasKey ? "••••••••" : ""}
					/>
				</FormGroup>
				{error && <Failure message={error} />}
			</DialogBody>
			<DialogFooter
				actions={
					<>
						<Button text="Cancel" onClick={onClose} />
						<Button
							intent="primary"
							text="Save"
							loading={busy}
							disabled={!name.trim() || !baseUrl.trim()}
							onClick={save}
						/>
					</>
				}
			/>
		</Dialog>
	);
};

const ModelsDialog = ({
	provider,
	onClose,
	onDone,
}: {
	provider: Provider;
	onClose: () => void;
	onDone: () => void;
}) => {
	const [selected, setSelected] = useState<string[]>(provider.models);
	const [found, setFound] = useState<string[]>([]);
	const [manual, setManual] = useState("");
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const ids = [...new Set([...found, ...selected])].sort();
	const toggle = (id: string) =>
		setSelected((s) =>
			s.includes(id) ? s.filter((x) => x !== id) : [...s, id],
		);
	const fetchModels = async () => {
		setError("");
		try {
			const result = await api<{ models: string[] }>(
				`${base}/${encodeURIComponent(provider.id)}/models`,
				{ method: "POST" },
			);
			setFound(result.models);
		} catch (e) {
			setError(errorOf(e));
		}
	};
	const addManual = () => {
		const id = manual.trim();
		if (!id) return;
		setSelected((s) => (s.includes(id) ? s : [...s, id]));
		setFound((f) => (f.includes(id) ? f : [...f, id]));
		setManual("");
	};
	const save = async () => {
		setBusy(true);
		try {
			await api(`${base}/${encodeURIComponent(provider.id)}`, {
				method: "PUT",
				body: { models: selected },
			});
			toast("Enabled models saved");
			onDone();
		} catch (e) {
			setError(errorOf(e));
			setBusy(false);
		}
	};
	return (
		<Dialog
			isOpen
			onClose={onClose}
			title={`Models for ${provider.name}`}
			icon="cube"
			style={{ width: 560 }}
		>
			<DialogBody>
				<div className="fossantir-row" style={{ marginBottom: 12 }}>
					<Button icon="refresh" text="Fetch models" onClick={fetchModels} />
					<span className="fossantir-muted">
						Lists the provider's /models endpoint. Servers without it take ids
						typed below.
					</span>
				</div>
				<div className="fossantir-row" style={{ marginBottom: 12 }}>
					<InputGroup
						className="fossantir-mono"
						placeholder="model id, for example gpt-4o-mini"
						value={manual}
						onChange={(e) => setManual(e.target.value)}
						onKeyDown={(e) => e.key === "Enter" && addManual()}
					/>
					<Button text="Add" onClick={addManual} disabled={!manual.trim()} />
				</div>
				{error && <Failure message={error} />}
				{ids.length === 0 && (
					<NonIdealState
						icon="cube"
						title="No models yet"
						description="Fetch the list or type a model id."
					/>
				)}
				<div className="fossantir-scroll">
					{ids.map((id) => (
						<div key={id} style={{ padding: "6px 0" }}>
							<Checkbox
								checked={selected.includes(id)}
								onChange={() => toggle(id)}
								label={id}
							/>
						</div>
					))}
				</div>
			</DialogBody>
			<DialogFooter
				actions={
					<>
						<Button text="Cancel" onClick={onClose} />
						<Button
							intent="primary"
							text="Save enabled models"
							loading={busy}
							onClick={save}
						/>
					</>
				}
			/>
		</Dialog>
	);
};

const Providers = () => {
	const providers = useLoad(() => api<Provider[]>(base));
	const [editing, setEditing] = useState<Provider | "new">();
	const [models, setModels] = useState<Provider>();
	const [removing, setRemoving] = useState<Provider>();
	const [failure, setFailure] = useState("");
	const remove = async () => {
		if (!removing) return;
		try {
			await api(`${base}/${encodeURIComponent(removing.id)}`, {
				method: "DELETE",
			});
			toast(`Removed ${removing.name}`);
			setRemoving(undefined);
			providers.reload();
		} catch (e) {
			setFailure(errorOf(e));
			setRemoving(undefined);
		}
	};
	if (providers.error) return <Failure message={providers.error} />;
	if (!providers.data) return <Loading />;
	return (
		<div>
			<div
				className="fossantir-row"
				style={{ justifyContent: "space-between", marginBottom: 12 }}
			>
				<span className="fossantir-muted">
					Enabled models appear in AIP Analyst and the other AIP apps. Keys stay
					on the server.
				</span>
				<Button
					intent="primary"
					icon="plus"
					text="Add provider"
					onClick={() => setEditing("new")}
				/>
			</div>
			{failure && <Failure message={failure} />}
			<div className="fossantir-card">
				{providers.data.length === 0 && (
					<NonIdealState
						icon="data-connection"
						title="No AI providers"
						description="Add an OpenAI compatible server or Anthropic to make models available."
					/>
				)}
				{providers.data.length > 0 && (
					<HTMLTable style={{ width: "100%" }}>
						<thead>
							<tr>
								<th>Name</th>
								<th>Type</th>
								<th>Base URL</th>
								<th>API key</th>
								<th>Enabled models</th>
								<th />
							</tr>
						</thead>
						<tbody>
							{providers.data.map((provider) => (
								<tr key={provider.id}>
									<td>{provider.name}</td>
									<td>{typeLabels[provider.type]}</td>
									<td className="fossantir-mono fossantir-muted">
										{provider.baseUrl}
									</td>
									<td className="fossantir-mono">
										{provider.hasKey ? (
											provider.keyHint
										) : (
											<span className="fossantir-muted">None</span>
										)}
									</td>
									<td>
										{provider.models.length === 0 && (
											<span className="fossantir-muted">None</span>
										)}
										{provider.models.map((id) => (
											<Tag
												key={id}
												minimal
												round
												style={{ marginRight: 4, marginBottom: 4 }}
											>
												{id}
											</Tag>
										))}
									</td>
									<td>
										<Button
											minimal
											small
											icon="cube"
											title="Models"
											onClick={() => setModels(provider)}
										/>
										<Button
											minimal
											small
											icon="edit"
											title="Edit"
											onClick={() => setEditing(provider)}
										/>
										<Button
											minimal
											small
											icon="trash"
											title="Delete"
											onClick={() => setRemoving(provider)}
										/>
									</td>
								</tr>
							))}
						</tbody>
					</HTMLTable>
				)}
			</div>
			{editing && (
				<ProviderDialog
					provider={editing === "new" ? undefined : editing}
					onClose={() => setEditing(undefined)}
					onDone={() => {
						setEditing(undefined);
						providers.reload();
					}}
				/>
			)}
			{models && (
				<ModelsDialog
					provider={models}
					onClose={() => setModels(undefined)}
					onDone={() => {
						setModels(undefined);
						providers.reload();
					}}
				/>
			)}
			<Alert
				isOpen={Boolean(removing)}
				intent="danger"
				icon="trash"
				confirmButtonText="Delete provider"
				cancelButtonText="Cancel"
				canEscapeKeyCancel
				onConfirm={remove}
				onCancel={() => setRemoving(undefined)}
			>
				<p>
					Delete {removing?.name}? Its enabled models disappear from AIP and its
					stored key is removed from the database.
				</p>
			</Alert>
		</div>
	);
};

const AipSwitch = () => {
	const settings = useLoad(() => api<{ enabled: boolean }>(`${base}/settings`));
	const [busy, setBusy] = useState(false);
	if (settings.loading) return <Loading />;
	if (settings.error) return <Failure message={settings.error} />;
	const toggle = async (enabled: boolean) => {
		setBusy(true);
		try {
			await api(`${base}/settings`, { method: "PUT", body: { enabled } });
			toast(enabled ? "AIP features turned on" : "AIP features turned off");
			settings.reload();
		} catch (e) {
			toast(errorOf(e), "danger");
		}
		setBusy(false);
	};
	return (
		<Switch
			checked={settings.data?.enabled ?? true}
			disabled={busy}
			label="AIP features for every user"
			onChange={(e) => toggle(e.currentTarget.checked)}
		/>
	);
};

type ComputeSettings = {
	workloads: Record<string, string>;
	providers: {
		id: string;
		name: string;
		description: string;
		configured: boolean;
		missing: string[];
	}[];
};

const workloadLabels: Record<string, string> = {
	transforms: "Python transforms",
	training: "Model training",
	"batch-inference": "Batch inference",
	"live-serving": "Live deployment endpoints",
};

const ComputeProviders = () => {
	const settings = useLoad(() => api<ComputeSettings>("/compute/api/settings"));
	const [busy, setBusy] = useState(false);
	if (settings.loading) return <Loading />;
	if (settings.error || !settings.data)
		return <Failure message={settings.error ?? "could not load compute settings"} />;
	const { workloads, providers } = settings.data;
	const choose = async (workload: string, provider: string) => {
		setBusy(true);
		try {
			await api("/compute/api/settings", {
				method: "PUT",
				body: { workloads: { [workload]: provider } },
			});
			toast(`${workloadLabels[workload] ?? workload} now runs on ${provider}`);
			settings.reload();
		} catch (e) {
			toast(errorOf(e), "danger");
		}
		setBusy(false);
	};
	return (
		<>
			{Object.entries(workloads).map(([workload, provider]) => {
				const picked = providers.find((p) => p.id === provider);
				return (
					<FormGroup
						key={workload}
						label={workloadLabels[workload] ?? workload}
						helperText={
							picked && !picked.configured
								? `Not configured, set ${picked.missing.join(", ")}`
								: picked?.description
						}
						intent={picked && !picked.configured ? "warning" : "none"}
					>
						<HTMLSelect
							value={provider}
							disabled={busy}
							onChange={(e) => choose(workload, e.currentTarget.value)}
						>
							{providers.map((p) => (
								<option key={p.id} value={p.id}>
									{p.configured ? p.name : `${p.name} (not configured)`}
								</option>
							))}
						</HTMLSelect>
					</FormGroup>
				);
			})}
		</>
	);
};

type ComputeJob = {
	id: string;
	label: string;
	workload: string;
	provider: string;
	state: string;
	createdAt: string;
	seconds: number | null;
	estimatedCostUsd: number;
	error: string | null;
};

const stateIntent: Record<string, "none" | "primary" | "success" | "danger" | "warning"> = {
	QUEUED: "none",
	RUNNING: "primary",
	SUCCEEDED: "success",
	FAILED: "danger",
	CANCELLED: "warning",
};

const live = (state: string) => state === "QUEUED" || state === "RUNNING";

const JobLogs = ({ job, onClose }: { job: ComputeJob; onClose: () => void }) => {
	const logs = useLoad(() =>
		api<{ logs: string; stdout: string | null; stderr: string | null }>(
			`/compute/api/jobs/${job.id}/logs`,
		),
	);
	const text = logs.data
		? [logs.data.stdout ?? logs.data.logs, logs.data.stderr].filter(Boolean).join("\n")
		: "";
	return (
		<Dialog isOpen onClose={onClose} title={`Logs for ${job.label}`} style={{ width: 720 }}>
			<DialogBody>
				{logs.error ? (
					<Failure message={logs.error} />
				) : !logs.data ? (
					<Loading />
				) : (
					<pre
						style={{
							margin: 0,
							maxHeight: 420,
							overflow: "auto",
							whiteSpace: "pre-wrap",
							overflowWrap: "break-word",
						}}
					>
						{text || job.error || "This job wrote no output."}
					</pre>
				)}
			</DialogBody>
			<DialogFooter
				actions={[
					<Button key="reload" icon="refresh" text="Reload logs" onClick={logs.reload} />,
					<Button key="close" text="Close" onClick={onClose} />,
				]}
			/>
		</Dialog>
	);
};

const ComputeJobs = () => {
	const jobs = useLoad(() => api<{ values: ComputeJob[] }>("/compute/api/jobs"));
	const [open, setOpen] = useState<ComputeJob | null>(null);
	const running = jobs.data?.values.some((job) => live(job.state)) ?? false;
	useEffect(() => {
		if (!running) return;
		const timer = setInterval(jobs.reload, 4000);
		return () => clearInterval(timer);
	}, [running, jobs.reload]);
	if (jobs.error) return <Failure message={jobs.error} />;
	if (!jobs.data) return <Loading />;
	const cancel = async (job: ComputeJob) => {
		try {
			await api(`/compute/api/jobs/${job.id}/cancel`, { method: "POST" });
			toast(`Cancelled ${job.label}`);
			jobs.reload();
		} catch (e) {
			toast(errorOf(e), "danger");
		}
	};
	return (
		<FormGroup label="Compute jobs">
			{jobs.data.values.length === 0 ? (
				<NonIdealState
					icon="layers"
					description="Jobs that run transforms, training or batch inference on a compute provider show up here."
				/>
			) : (
				<HTMLTable compact style={{ width: "100%", fontVariantNumeric: "tabular-nums" }}>
					<thead>
						<tr>
							<th>Job</th>
							<th>Workload</th>
							<th>Provider</th>
							<th>State</th>
							<th>Started</th>
							<th>Cost</th>
							<th />
						</tr>
					</thead>
					<tbody>
						{jobs.data.values.slice(0, 50).map((job) => (
							<tr key={job.id}>
								<td style={{ overflowWrap: "anywhere" }}>{job.label}</td>
								<td>{job.workload}</td>
								<td>{job.provider}</td>
								<td>
									<Tag minimal intent={stateIntent[job.state] ?? "none"}>
										{job.state.toLowerCase()}
									</Tag>
								</td>
								<td>{new Date(job.createdAt).toLocaleString()}</td>
								<td>${job.estimatedCostUsd.toFixed(4)}</td>
								<td style={{ whiteSpace: "nowrap", textAlign: "right" }}>
									<Button small minimal text="View logs" onClick={() => setOpen(job)} />
									{live(job.state) && (
										<Button small minimal intent="danger" text="Cancel job" onClick={() => cancel(job)} />
									)}
								</td>
							</tr>
						))}
					</tbody>
				</HTMLTable>
			)}
			{open && <JobLogs job={open} onClose={() => setOpen(null)} />}
		</FormGroup>
	);
};

const App = () => (
	<Page title="AI models" icon="data-connection">
		<AipSwitch />
		<ComputeProviders />
		<ComputeJobs />
		<Providers />
	</Page>
);

mountApp(App);
