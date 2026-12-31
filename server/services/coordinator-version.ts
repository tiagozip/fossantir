import { kvGet, kvSet } from "../db";
import { json, type Service } from "../router";

const parse = (value: string) => {
	const [major, minor, patch] = value.split("-")[0].split(".").map(Number);
	return { major, minor, patch };
};

const handle: Service["handle"] = async ({ path, method }) => {
	if (method !== "GET") return undefined;
	const action = path.split("/").at(-1);
	if (action !== "version" && action !== "latest-bootstrapper-version") return undefined;
	const bootstrapper = action === "latest-bootstrapper-version";
	const namespace = bootstrapper ? "bootvisor" : "magritte-coordinator";
	const key = bootstrapper ? "latest-version" : "version";
	const stored = await kvGet<{ version: string }>(namespace, key);
	if (stored) return json({ version: parse(stored.version) });
	const initial = { version: (bootstrapper ? process.env.FOSSANTIR_BOOTVISOR_VERSION : process.env.FOSSANTIR_COORDINATOR_VERSION) ?? "1.141.0" };
	await kvSet(namespace, key, initial);
	return json({ version: parse(initial.version) });
};

const mount = (base: string, action: string): Service => ({ name: `coordinator-${action}-${base}`, prefix: `${base}/${action}`, handle });
export const coordinatorVersion = mount("/ai-fde/api", "version");
export const latestBootstrapperVersion = mount("/ai-fde/api", "latest-bootstrapper-version");
export const nativeCoordinatorVersion = mount("/magritte-coordinator/api", "version");
export const nativeLatestBootstrapperVersion = mount("/magritte-coordinator/api", "latest-bootstrapper-version");
