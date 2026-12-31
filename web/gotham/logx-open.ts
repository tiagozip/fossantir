export const boardIsOpening = (search: string, currentId?: string) => {
	const wanted = new URLSearchParams(search).get("plan");
	return !!wanted && wanted !== currentId;
};
