export const parseCsv = (input: string) => {
	const text = input.replace(/^\uFEFF/, "");
	const rows: string[][] = [];
	let row: string[] = [];
	let cell = "";
	let quoted = false;
	let wasQuoted = false;
	const endRow = () => {
		row.push(cell);
		if (row.length > 1 || row[0] !== "" || wasQuoted) rows.push(row);
		row = [];
		cell = "";
		wasQuoted = false;
	};
	for (let i = 0; i < text.length; i++) {
		const c = text[i];
		if (quoted) {
			if (c !== '"') {
				cell += c;
				continue;
			}
			if (text[i + 1] === '"') {
				cell += '"';
				i++;
				continue;
			}
			quoted = false;
			continue;
		}
		if (c === '"' && cell === "") {
			quoted = true;
			wasQuoted = true;
			continue;
		}
		if (c === ",") {
			row.push(cell);
			cell = "";
			wasQuoted = false;
			continue;
		}
		if (c === "\n" || c === "\r") {
			if (c === "\r" && text[i + 1] === "\n") i++;
			endRow();
			continue;
		}
		cell += c;
	}
	if (cell !== "" || row.length || wasQuoted) endRow();
	return rows;
};

const cellOf = (value: string, alone: boolean) => {
	if (value === "" && alone) return '""';
	if (!/[",\r\n]/.test(value)) return value;
	return `"${value.replaceAll('"', '""')}"`;
};

export const stringifyCsv = (rows: string[][]) =>
	rows.length
		? `${rows.map((row) => row.map((value) => cellOf(value, row.length === 1)).join(",")).join("\n")}\n`
		: "";
