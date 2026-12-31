export const settingsEndpoint = (service: string, operation: string, path: string) => {
	if (service !== "UserSettingsService") return undefined;
	if (path === "/batch/settings") return "notificationsApi";
	if (path === "/config/user") return "opusServerApi";
	if (path === "/user-settings" || path.startsWith("/user-settings/")) return "controlPanelApi";
	if (path === "/settings" && (operation === "getSettings" || operation === "updateSettings")) return "notificationsApi";
	if (path === "/settings" || path.startsWith("/settings/")) return "monocleApi";
	return undefined;
};
