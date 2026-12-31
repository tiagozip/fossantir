export const SLIDES_SHARE_SUCCESS = "Link copied.";
export const SLIDES_SHARE_FAILURE = "Could not copy link. Copy the page address to share.";

export const copyShareLink = async (clipboard: Pick<Clipboard, "writeText"> | undefined, href: string) => {
	if (!clipboard) return SLIDES_SHARE_FAILURE;
	try {
		await clipboard.writeText(href);
		return SLIDES_SHARE_SUCCESS;
	} catch {
		return SLIDES_SHARE_FAILURE;
	}
};
