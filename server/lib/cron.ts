type FieldSpec = {
	min: number;
	max: number;
	names?: string[];
	offset?: number;
};

const monthNames = [
	"JAN",
	"FEB",
	"MAR",
	"APR",
	"MAY",
	"JUN",
	"JUL",
	"AUG",
	"SEP",
	"OCT",
	"NOV",
	"DEC",
];
const dayNames = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];

const specs: Record<string, FieldSpec> = {
	second: { min: 0, max: 59 },
	minute: { min: 0, max: 59 },
	hour: { min: 0, max: 23 },
	dom: { min: 1, max: 31 },
	month: { min: 1, max: 12, names: monthNames, offset: 1 },
	dowUnix: { min: 0, max: 7, names: dayNames, offset: 0 },
	dowQuartz: { min: 1, max: 7, names: dayNames, offset: 1 },
};

export type Cron = {
	seconds: Set<number>;
	minutes: Set<number>;
	hours: Set<number>;
	days: Set<number> | null;
	months: Set<number>;
	weekdays: Set<number> | null;
};

const parseValue = (raw: string, spec: FieldSpec) => {
	const upper = raw.toUpperCase();
	const named = spec.names?.indexOf(upper) ?? -1;
	if (named >= 0) return named + (spec.offset ?? 0);
	if (!/^\d+$/.test(raw)) throw new Error(`invalid value ${raw}`);
	return Number(raw);
};

const parseField = (text: string, spec: FieldSpec) => {
	const values = new Set<number>();
	for (const part of text.split(",")) {
		const [range, stepText, extra] = part.split("/");
		if (extra !== undefined || part === "") throw new Error("invalid field");
		const step = stepText === undefined ? 1 : Number(stepText);
		if (!Number.isInteger(step) || step < 1) throw new Error("invalid step");
		let from = spec.min;
		let to = spec.max;
		if (range !== "*" && range !== "?") {
			const [startText, endText, more] = range.split("-");
			if (more !== undefined) throw new Error("invalid range");
			from = parseValue(startText, spec);
			to =
				endText !== undefined
					? parseValue(endText, spec)
					: stepText !== undefined
						? spec.max
						: from;
		}
		if (from < spec.min || to > spec.max || from > to)
			throw new Error("value out of range");
		for (let value = from; value <= to; value += step) values.add(value);
	}
	return values;
};

const isAny = (text: string) => text === "*" || text === "?";

export const parseCron = (expression: string): Cron => {
	const parts = expression.trim().split(/\s+/).filter(Boolean);
	if (parts.length < 5 || parts.length > 7)
		throw new Error("The cron expression has the wrong number of parts");
	const quartz = parts.length > 5;
	const [second, minute, hour, dom, month, dow] = quartz
		? parts
		: ["0", ...parts];
	const dowSet = isAny(dow)
		? null
		: parseField(dow, quartz ? specs.dowQuartz : specs.dowUnix);
	const weekdays = dowSet
		? new Set([...dowSet].map((value) => (quartz ? value - 1 : value % 7)))
		: null;
	return {
		seconds: parseField(second, specs.second),
		minutes: parseField(minute, specs.minute),
		hours: parseField(hour, specs.hour),
		days: isAny(dom) ? null : parseField(dom, specs.dom),
		months: parseField(month, specs.month),
		weekdays,
	};
};

export const validateCron = (expression: string) => {
	try {
		parseCron(expression);
		return undefined;
	} catch (error) {
		return error instanceof Error ? error.message : String(error);
	}
};

export const validTimeZone = (timeZone: string) => {
	try {
		new Intl.DateTimeFormat("en-US", { timeZone });
		return true;
	} catch {
		return false;
	}
};

const offsetCache = new Map<string, Intl.DateTimeFormat>();

const zoneOffset = (instant: number, timeZone: string) => {
	let format = offsetCache.get(timeZone);
	if (!format) {
		format = new Intl.DateTimeFormat("en-US", {
			timeZone,
			hourCycle: "h23",
			year: "numeric",
			month: "numeric",
			day: "numeric",
			hour: "numeric",
			minute: "numeric",
			second: "numeric",
		});
		offsetCache.set(timeZone, format);
	}
	const fields: Record<string, number> = {};
	for (const part of format.formatToParts(new Date(instant)))
		if (part.type !== "literal") fields[part.type] = Number(part.value);
	const local = Date.UTC(
		fields.year,
		fields.month - 1,
		fields.day,
		fields.hour,
		fields.minute,
		fields.second,
	);
	return local - Math.floor(instant / 1000) * 1000;
};

const toInstant = (local: number, timeZone: string) => {
	const first = local - zoneOffset(local, timeZone);
	return local - zoneOffset(first, timeZone);
};

const sorted = (values: Set<number>) => [...values].sort((a, b) => a - b);

export const nextRunTimes = (
	expression: string,
	timeZone: string,
	count: number,
	from = new Date(),
) => {
	const cron = parseCron(expression);
	if (!validTimeZone(timeZone)) throw new Error("Unknown time zone");
	const seconds = sorted(cron.seconds);
	const minutes = sorted(cron.minutes);
	const hours = sorted(cron.hours);
	const results: Date[] = [];
	const start = from.getTime();
	const startLocal = start + zoneOffset(start, timeZone);
	const day = new Date(startLocal);
	day.setUTCHours(0, 0, 0, 0);
	for (let step = 0; step < 366 * 8 && results.length < count; step++) {
		const date = new Date(day.getTime() + step * 86400000);
		const matchesDay =
			cron.months.has(date.getUTCMonth() + 1) &&
			(cron.days === null || cron.days.has(date.getUTCDate())) &&
			(cron.weekdays === null || cron.weekdays.has(date.getUTCDay())) &&
			(cron.days === null ||
				cron.weekdays === null ||
				cron.days.has(date.getUTCDate()) ||
				cron.weekdays.has(date.getUTCDay()));
		if (!matchesDay) continue;
		for (const hour of hours)
			for (const minute of minutes)
				for (const second of seconds) {
					const local =
						date.getTime() + hour * 3600000 + minute * 60000 + second * 1000;
					const instant = toInstant(local, timeZone);
					if (instant <= start) continue;
					if (results.length < count && !results.some((r) => +r === instant))
						results.push(new Date(instant));
				}
	}
	return results.sort((a, b) => +a - +b).slice(0, count);
};
