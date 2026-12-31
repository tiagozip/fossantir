const MAX_PATTERN = 512;
const MAX_WORK = 1e9;

type Frame = { quantified: boolean; alternates: boolean };

const quantifierLength = (pattern: string, index: number) => {
	const char = pattern[index];
	if (char === "*" || char === "+") return 1;
	if (char !== "{") return 0;
	return /^\{\d+(?:,\d*)?\}/.exec(pattern.slice(index))?.[0].length ?? 0;
};

const analyse = (pattern: string) => {
	if (pattern.length > MAX_PATTERN) return undefined;
	if (/\\(?:[1-9]|k<)/.test(pattern)) return undefined;
	const stack: Frame[] = [];
	let top: Frame = { quantified: false, alternates: false };
	let inClass = false;
	let unbounded = 0;
	for (let i = 0; i < pattern.length; i++) {
		const char = pattern[i];
		if (char === "\\") {
			i++;
			continue;
		}
		if (inClass) {
			if (char === "]") inClass = false;
			continue;
		}
		if (char === "[") {
			inClass = true;
			continue;
		}
		if (char === "(") {
			stack.push(top);
			top = { quantified: false, alternates: false };
			continue;
		}
		if (char === "|") {
			top.alternates = true;
			continue;
		}
		if (char === ")") {
			const inner = top;
			top = stack.pop() ?? { quantified: false, alternates: false };
			const length = quantifierLength(pattern, i + 1);
			if (length && (inner.quantified || inner.alternates)) return undefined;
			if (inner.quantified || length) top.quantified = true;
			if (length) unbounded++;
			continue;
		}
		const length = quantifierLength(pattern, i);
		if (length) {
			top.quantified = true;
			unbounded++;
			i += length - 1;
		}
	}
	return unbounded;
};

export const regexWorkFits = (pattern: string, textLength: number) => {
	const degree = analyse(pattern);
	if (degree === undefined) return false;
	return textLength ** Math.min(4, Math.max(1, degree)) <= MAX_WORK;
};

export const safeRegexTest = (
	pattern: string,
	flags: string | undefined,
	text: string,
): boolean | undefined => {
	if (!regexWorkFits(pattern, text.length)) return undefined;
	try {
		return new RegExp(pattern, flags).test(text);
	} catch {
		return undefined;
	}
};

export const safeRegex = (pattern: string, flags?: string, textBudget = 4096) => {
	if (!regexWorkFits(pattern, textBudget)) return undefined;
	try {
		return new RegExp(pattern, flags);
	} catch {
		return undefined;
	}
};
