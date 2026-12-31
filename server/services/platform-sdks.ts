import { readFile } from "fs/promises";
import { join } from "path";
import { kvGet, kvSet } from "../db";
import { json, type Service } from "../router";

const versions = async () => {
	const cached = await kvGet<string[]>("platform-sdks", "foundry-sdk-versions");
	if (cached) return cached;
	const lock = await readFile(join(import.meta.dir, "../../bun.lock"), "utf8");
	const found = [...lock.matchAll(/@osdk\/foundry@([0-9]+\.[0-9]+\.[0-9]+)/g)].map(
		(match) => match[1],
	);
	if (found.length) {
		await kvSet("platform-sdks", "foundry-sdk-versions", found);
		return found;
	}
	const guide = await readFile(join(import.meta.dir, "../../docs/guides/osdk.md"), "utf8");
	const documented = [
		...guide.matchAll(/@osdk\/foundry` ([0-9]+\.[0-9]+\.[0-9]+)/g),
	].map((match) => match[1]);
	await kvSet("platform-sdks", "foundry-sdk-versions", documented);
	return documented;
};

export default {
	name: "platform-sdks",
	prefix: "/ai-fde/api/platform-sdks/foundry-sdk/latest",
	async handle({ path, url, method }) {
		if (method !== "GET") return undefined;
		const available = await versions();
		const majorText = path.split("/").at(-1);
		const requestedMajor = majorText === "latest" ? undefined : Number(majorText);
		const minimumMinor = Number(url.searchParams.get("minimumMinorVersion") ?? 0);
		const compatible = available
			.filter((version) => {
				const [major, minor] = version.split(".").map(Number);
				return (
					(requestedMajor === undefined || major === requestedMajor) &&
					minor >= minimumMinor
				);
			})
			.sort((left, right) => right.localeCompare(left, undefined, { numeric: true }));
		if (!compatible[0])
			return json({ errorName: "Default:NotFound", parameters: {} }, 404);
		return json(compatible[0]);
	},
} satisfies Service;
