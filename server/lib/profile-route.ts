export const profileRedirect = (path: string, currentUserId: string) => {
	const match = /^\/workspace\/profile(?:\/([^/]*))?\/?$/.exec(path);
	if (!match) return undefined;
	const id = match[1];
	if (!id || id === "current" || id === encodeURIComponent(currentUserId))
		return "/workspace/settings/profile";
	return `/workspace/settings/users/${id}`;
};
