import * as XLSX from "xlsx";

export type WorkbookSheet = {
	name: string;
	content: string;
	fields: { name: string; type: string; nullable: boolean }[];
};

export type WorkbookResult =
	| { sheets: WorkbookSheet[] }
	| { status: number; errorName: string };

const stringifyCsv = (rows: any[][]): string => {
	return rows.map((row) =>
		row.map(val => {
			if (val === null || val === undefined) return "";
			let str = "";
			if (val instanceof Date) {
				str = val.toISOString();
			} else {
				str = String(val);
			}
			if (str.includes('"') || str.includes(',') || str.includes('\n') || str.includes('\r')) {
				return `"${str.replace(/"/g, '""')}"`;
			}
			return str;
		}).join(",")
	).join("\n") + "\n";
};

export const convertWorkbook = async (
	data: ArrayBuffer,
): Promise<WorkbookResult> => {
	try {
		const workbook = XLSX.read(data, {
			type: "array",
			cellDates: true,
		});

		const sheets: WorkbookSheet[] = [];

		for (const sheetName of workbook.SheetNames) {
			const worksheet = workbook.Sheets[sheetName];
			const rows = XLSX.utils.sheet_to_json(worksheet, { header: 1, defval: "" }) as any[][];

			if (rows.length === 0) {
				sheets.push({
					name: sheetName,
					content: "",
					fields: [],
				});
				continue;
			}

			const header = rows[0];
			const fields = header.map((value: any, index: number) => {
				const str = String(value).trim();
				return {
					name: str ? str : `column_${index + 1}`,
					type: "STRING",
					nullable: true,
				};
			});

			rows[0] = fields.map((f: any) => f.name);

			sheets.push({
				name: sheetName,
				content: stringifyCsv(rows),
				fields,
			});
		}

		return { sheets };
	} catch (error) {
		return { status: 400, errorName: "ExcelV2Service:InvalidWorkbook" };
	}
};
