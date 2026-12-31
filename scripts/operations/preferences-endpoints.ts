export const preferencesEndpoint = (service: string, path: string) => {
	if (service !== "UserPreferencesService") return undefined;
	if (!/^\/user-preferences(?:\/|$)/.test(path)) return undefined;
	return /^\/user-preferences\/(configurations|overrides|evaluate|test-evaluate)(?:\/|$)/.test(
		path,
	)
		? "backpack-rest"
		: "hubbleApi";
};
