export type CodexUnit = {
	name: string;
	alternateNames: string[];
	quantity: string;
	factor: number;
	offset: number;
};

type Def = [name: string, alternates: string[], factor: number, offset?: number];

const quantityDefs: Record<string, Def[]> = {
	length: [
		["meter", ["m", "meters", "metre", "metres"], 1],
		["kilometer", ["km", "kilometers", "kilometre", "kilometres"], 1000],
		["centimeter", ["cm", "centimeters", "centimetre"], 0.01],
		["millimeter", ["mm", "millimeters", "millimetre"], 0.001],
		["micrometer", ["um", "µm", "micrometers", "micron"], 1e-6],
		["nanometer", ["nm", "nanometers"], 1e-9],
		["inch", ["in", "inches"], 0.0254],
		["foot", ["ft", "feet"], 0.3048],
		["yard", ["yd", "yards"], 0.9144],
		["mile", ["mi", "miles"], 1609.344],
		["nautical mile", ["nmi", "nautical miles"], 1852],
	],
	mass: [
		["kilogram", ["kg", "kilograms"], 1],
		["gram", ["g", "grams"], 0.001],
		["milligram", ["mg", "milligrams"], 1e-6],
		["metric ton", ["t", "tonne", "tonnes", "metric tons"], 1000],
		["pound", ["lb", "lbs", "pounds"], 0.45359237],
		["ounce", ["oz", "ounces"], 0.028349523125],
	],
	time: [
		["second", ["s", "sec", "seconds"], 1],
		["millisecond", ["ms", "milliseconds"], 0.001],
		["microsecond", ["us", "µs", "microseconds"], 1e-6],
		["minute", ["min", "minutes"], 60],
		["hour", ["h", "hr", "hours"], 3600],
		["day", ["d", "days"], 86400],
		["week", ["wk", "weeks"], 604800],
	],
	temperature: [
		["kelvin", ["K", "kelvins"], 1],
		["celsius", ["°C", "C", "degC", "degrees celsius"], 1, 273.15],
		["fahrenheit", ["°F", "F", "degF", "degrees fahrenheit"], 5 / 9, 255.3722222222222],
		["rankine", ["°R", "R", "degR"], 5 / 9],
	],
	pressure: [
		["pascal", ["Pa", "pascals"], 1],
		["kilopascal", ["kPa", "kilopascals"], 1000],
		["megapascal", ["MPa", "megapascals"], 1e6],
		["bar", ["bars"], 1e5],
		["millibar", ["mbar", "millibars"], 100],
		["atmosphere", ["atm", "atmospheres"], 101325],
		["psi", ["pounds per square inch"], 6894.757293168],
		["millimeter of mercury", ["mmHg"], 133.322387415],
	],
	energy: [
		["joule", ["J", "joules"], 1],
		["kilojoule", ["kJ", "kilojoules"], 1000],
		["megajoule", ["MJ", "megajoules"], 1e6],
		["watt hour", ["Wh", "watt hours"], 3600],
		["kilowatt hour", ["kWh", "kilowatt hours"], 3.6e6],
		["calorie", ["cal", "calories"], 4.184],
		["kilocalorie", ["kcal", "kilocalories"], 4184],
		["british thermal unit", ["BTU", "Btu"], 1055.05585262],
	],
	power: [
		["watt", ["W", "watts"], 1],
		["kilowatt", ["kW", "kilowatts"], 1000],
		["megawatt", ["MW", "megawatts"], 1e6],
		["horsepower", ["hp"], 745.69987158227],
	],
	speed: [
		["meter per second", ["m/s", "mps"], 1],
		["kilometer per hour", ["km/h", "kph", "kmh"], 1 / 3.6],
		["mile per hour", ["mph", "mi/h"], 0.44704],
		["knot", ["kn", "kt", "knots"], 1852 / 3600],
		["foot per second", ["ft/s", "fps"], 0.3048],
	],
	volume: [
		["cubic meter", ["m3", "m^3", "m³"], 1],
		["liter", ["L", "l", "liters", "litre", "litres"], 0.001],
		["milliliter", ["mL", "ml", "milliliters"], 1e-6],
		["gallon", ["gal", "gallons"], 0.003785411784],
		["barrel", ["bbl", "barrels"], 0.158987294928],
	],
	area: [
		["square meter", ["m2", "m^2", "m²"], 1],
		["square kilometer", ["km2", "km^2", "km²"], 1e6],
		["hectare", ["ha", "hectares"], 1e4],
		["acre", ["ac", "acres"], 4046.8564224],
		["square foot", ["ft2", "ft^2", "sq ft"], 0.09290304],
	],
	frequency: [
		["hertz", ["Hz"], 1],
		["kilohertz", ["kHz"], 1000],
		["megahertz", ["MHz"], 1e6],
		["gigahertz", ["GHz"], 1e9],
		["revolutions per minute", ["rpm", "RPM"], 1 / 60],
	],
	force: [
		["newton", ["N", "newtons"], 1],
		["kilonewton", ["kN", "kilonewtons"], 1000],
		["pound force", ["lbf"], 4.4482216152605],
	],
	voltage: [
		["volt", ["V", "volts"], 1],
		["millivolt", ["mV", "millivolts"], 0.001],
		["kilovolt", ["kV", "kilovolts"], 1000],
	],
	current: [
		["ampere", ["A", "amp", "amps", "amperes"], 1],
		["milliampere", ["mA", "milliamps"], 0.001],
	],
	ratio: [
		["unitless", ["ratio", "fraction"], 1],
		["percent", ["%", "pct"], 0.01],
		["permille", ["‰"], 0.001],
	],
	"data size": [
		["byte", ["B", "bytes"], 1],
		["kilobyte", ["KB", "kilobytes"], 1e3],
		["megabyte", ["MB", "megabytes"], 1e6],
		["gigabyte", ["GB", "gigabytes"], 1e9],
		["terabyte", ["TB", "terabytes"], 1e12],
		["bit", ["b", "bits"], 0.125],
	],
};

export const units: CodexUnit[] = Object.entries(quantityDefs).flatMap(
	([quantity, defs]) =>
		defs.map(([name, alternateNames, factor, offset]) => ({
			name,
			alternateNames,
			quantity,
			factor,
			offset: offset ?? 0,
		})),
);

const exact = new Map<string, CodexUnit>();
const folded = new Map<string, CodexUnit[]>();
for (const unit of units) {
	for (const key of [unit.name, ...unit.alternateNames]) {
		if (!exact.has(key)) exact.set(key, unit);
		const lower = key.toLowerCase();
		folded.set(lower, [...(folded.get(lower) ?? []), unit]);
	}
}

export const unitNames = (registry = units) => registry.map((unit) => unit.name);

export const quantityNames = (registry = units) => [...new Set(registry.map((unit) => unit.quantity))];

export const findQuantity = (name: string, registry = units) => {
	const key = quantityNames(registry).find(
		(quantity) => quantity.toLowerCase() === name.toLowerCase(),
	);
	if (!key) return undefined;
	return {
		name: key,
		units: registry.filter((unit) => unit.quantity === key).map((u) => u.name),
	};
};

export const findUnit = (name: string, registry = units): CodexUnit | undefined => {
	if (registry !== units) {
		const exact = registry.find((unit) => [unit.name, ...unit.alternateNames].includes(name));
		if (exact) return exact;
		const candidates = registry.filter((unit) => [unit.name, ...unit.alternateNames].some((alias) => alias.toLowerCase() === name.toLowerCase()));
		return candidates.length === 1 ? candidates[0] : undefined;
	}
	const hit = exact.get(name);
	if (hit) return hit;
	const candidates = folded.get(name.toLowerCase());
	if (candidates && new Set(candidates).size === 1) return candidates[0];
	return undefined;
};

export const describeUnit = (unit: CodexUnit) => ({
	name: unit.name,
	alternateNames: unit.alternateNames,
});

export const conversionsFor = (name: string, registry = units): string[] => {
	const unit = findUnit(name, registry);
	if (!unit) return [];
	return registry
		.filter((other) => other.quantity === unit.quantity && other !== unit)
		.map((other) => other.name);
};

export const conversionsForV2 = (name: string, registry = units) => {
	const unit = findUnit(name, registry);
	const result: Record<string, { factor: number; offset: number }> = {};
	if (!unit) return result;
	for (const other of registry) {
		if (other.quantity !== unit.quantity || other === unit) continue;
		result[other.name] = {
			factor: unit.factor / other.factor,
			offset: (unit.offset - other.offset) / other.factor,
		};
	}
	return result;
};

export const convert = (value: number, from: string, to: string) => {
	const source = findUnit(from);
	const target = findUnit(to);
	if (!source || !target || source.quantity !== target.quantity)
		return undefined;
	const base = value * source.factor + source.offset;
	return (base - target.offset) / target.factor;
};
