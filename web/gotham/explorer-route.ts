export const replaceExplorerRoute = (url: string) => {
	history.replaceState(null, "", url);
	dispatchEvent(new Event("gotham:route"));
};
