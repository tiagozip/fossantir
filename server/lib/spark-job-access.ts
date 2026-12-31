import { assertAccess, authorize, READ } from "./access";
import { runs } from "../services/job-tracker";

const locatorOf = (jobId: string) => (jobId.startsWith("ri.") ? jobId.split(".").slice(4).join(".") : jobId);

export const runForJobKey = (key: string) =>
	runs().find((run) => {
		const locator = locatorOf(run.jobId);
		return key === run.jobId || key === locator || key.startsWith(`${locator}.`);
	});

export const assertJobAccess = async (key: string, operation: string = READ) => {
	const run = runForJobKey(key);
	if (run) await assertAccess(run.datasetRid, operation);
};

export const jobAccessible = async (key: string, operation: string = READ) => {
	const run = runForJobKey(key);
	return !run || (await authorize(run.datasetRid, operation)).allowed;
};

export const buildAccessible = async (buildRid: string, operation: string = READ) => {
	const run = runs().find((entry) => entry.buildId === buildRid);
	return !run || (await authorize(run.datasetRid, operation)).allowed;
};
