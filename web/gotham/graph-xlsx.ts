export type XlsxRow = Record<string, string>;

export const xlsxRows = (items: { type: string; title: string; properties: [string, unknown][] }[]) => {
	const columns: string[] = [];
	for (const item of items) for (const [key] of item.properties) if (!columns.includes(key)) columns.push(key);
	return items.map((item) => {
		const row: XlsxRow = { Type: item.type, Title: item.title };
		for (const key of columns) {
			const found = item.properties.find(([name]) => name === key);
			row[key] = found ? String(found[1] ?? "") : "";
		}
		return row;
	});
};

export const xlsxBytes = async (rows: XlsxRow[], sheetName: string): Promise<Uint8Array> => {
	const XLSX = await import("xlsx");
	const book = XLSX.utils.book_new();
	XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(rows), sheetName.replace(/[\\/?*[\]:]/g, " ").slice(0, 31) || "Objects");
	return new Uint8Array(XLSX.write(book, { type: "array", bookType: "xlsx" }));
};
