export const workloads = [
	"transforms",
	"training",
	"batch-inference",
	"live-serving",
] as const;

export type Workload = (typeof workloads)[number];

export const providerIds = ["local", "modal", "beam"] as const;

export type ProviderId = (typeof providerIds)[number];

export type Runtime = "python" | "node";

export type GpuSpec = { type: string; count: number };

export type Resources = {
	cpu: number;
	memoryMb: number;
	gpu?: GpuSpec;
	timeoutS: number;
};

export type JobInput = { path: string; url: string };

export type JobOutput = { path: string; url?: string };

export type JobSpec = {
	label: string;
	workload: Workload;
	runtime: Runtime;
	command: string[];
	files?: Record<string, string | Uint8Array | { path: string }>;
	requirements?: string[];
	inputs?: JobInput[];
	outputs?: JobOutput[];
	env?: Record<string, string>;
	resources?: Partial<Resources>;
};

export type WireJob = {
	runtime: Runtime;
	command: string[];
	files: Record<string, string>;
	copies?: Record<string, string>;
	requirements: string[];
	inputs: JobInput[];
	outputs: JobOutput[];
	env: Record<string, string>;
	timeoutS: number;
	resources: Resources;
};

export type RunnerResult = {
	exitCode: number;
	error: string | null;
	stdout: string;
	stderr: string;
	outputs: Record<string, { base64?: string; uploaded?: boolean; size?: number }>;
	seconds: number;
};

export type ProviderState = "QUEUED" | "RUNNING" | "SUCCEEDED" | "FAILED" | "CANCELLED";

export type ProviderStatus = {
	state: ProviderState;
	result?: RunnerResult;
	error?: string;
	logs?: string;
};

export type ProviderInfo = {
	id: ProviderId;
	name: string;
	description: string;
	configured: boolean;
	missing: string[];
	credentials: { env: string; ref: string }[];
	gpus: string[];
	endpoints: boolean;
};

export type EndpointConfig = { url: string; provider: ProviderId };

export type ComputeProvider = {
	id: ProviderId;
	name: string;
	description: string;
	credentials: { env: string; ref: string; optional?: boolean }[];
	gpus: string[];
	hourlyUsd: (resources: Resources) => number;
	submit: (job: WireJob, jobId: string) => Promise<string>;
	status: (handle: string) => Promise<ProviderStatus>;
	cancel: (handle: string) => Promise<void>;
	invokeEndpoint?: (endpoint: string, payload: unknown) => Promise<unknown>;
	deployModel?: (versionRid: string, model: unknown, bundle: string) => Promise<string>;
};

export const defaultResources: Resources = {
	cpu: 1,
	memoryMb: 2048,
	timeoutS: 3600,
};
