export const exportDocuments = <T extends { title: string; body: string }>(documents: T[]) =>
	documents.slice(0, 10_000).map(({ title, body }) => ({ title, body }));

export const currentExport = (started: number, current: number) => started === current;
