export const demoData = () => process.env.FOSSANTIR_DEMO_DATA === "1";

export const defaultProjectRid = () => (demoData() ? "ri.compass.main.folder.proj-demo" : "ri.compass.main.folder.home");

const purgeHooks: Array<() => unknown> = [];

export const onDemoPurge = (hook: () => unknown) => {
	purgeHooks.push(hook);
};

export const runDemoPurgeHooks = async () => {
	for (const hook of purgeHooks) await hook();
};
