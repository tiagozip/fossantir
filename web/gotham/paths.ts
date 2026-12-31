export const gothamPaths = {
	gaia: "gaiaHomeApp",
	graph: "graph",
	explorer: "objectExplorer",
	workbench: "targetWorkbench",
	dossier: "dossier",
	browser: "browser",
	sheets: "sheets",
	slides: "slidesHomeApp",
	chat: "gothamChatApp",
	inbox: "inboxApp",
	warroom: "operation",
	logx: "logx",
	maverick: "maverick",
	video: "fmv-player",
	satellites: "satellites",
	settings: "gotham-settings",
} as const;

export type GothamApp = keyof typeof gothamPaths;

const gaiaHomeTabs: Record<string, GothamApp> = { sheets: "sheets", videos: "video" };

export const gothamAppFor = (segment: string | undefined, hash = "") => {
	const tab = segment === gothamPaths.gaia && new URLSearchParams(hash.replace(/^#\/?\??/, "")).get("tab");
	return (tab && gaiaHomeTabs[tab]) || (Object.keys(gothamPaths) as GothamApp[]).find((id) => gothamPaths[id] === segment);
};

export const gothamHref = (app: string) => {
	const path = gothamPaths[app as GothamApp];
	return path ? `/workspace/${path}` : undefined;
};
