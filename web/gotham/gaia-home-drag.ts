export const homeArtifactDrag = (transfer: DataTransfer, href: string, origin: string) => {
	const url = new URL(href, origin);
	if (url.origin !== origin || url.username || url.password || !url.pathname.startsWith("/workspace/")) return;
	transfer.effectAllowed = "copy";
	transfer.setData("text/uri-list", url.href);
};

export const objectLinkDrag = (transfer: DataTransfer, type: string, pk: string, title: string, origin: string) => {
	const url = new URL("/workspace/dossier", origin);
	url.searchParams.set("object", `${type}/${pk}`);
	transfer.effectAllowed = "copyLink";
	transfer.setData("text/uri-list", url.href);
	transfer.setData("text/plain", title);
};
