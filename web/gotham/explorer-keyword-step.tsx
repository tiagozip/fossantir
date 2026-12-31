import { Button, ButtonGroup, HTMLSelect, InputGroup, Popover, Switch, Tag } from "@blueprintjs/core";
import { useState } from "react";
import { type KeywordTerm, keywordTerms, type Step } from "./explorer-path";

type Keyword = Extract<Step, { kind: "keyword" }>;

const cleanTerm = (term: KeywordTerm): KeywordTerm => {
	const out: KeywordTerm = { text: term.text };
	if (term.not) out.not = true;
	if (term.prefix) out.prefix = true;
	if (term.exact) out.exact = true;
	if (term.property) out.property = term.property;
	return out;
};

const build = (terms: KeywordTerm[], op: "and" | "or"): Keyword => {
	const [first, ...more] = terms.map(cleanTerm);
	const out: Keyword = { kind: "keyword", ...first };
	if (!more.length) return out;
	return { ...out, op, more };
};

export const KeywordStep = ({ step, label, properties, onChange }: { step: Keyword; label: string; properties: { key: string; label: string }[]; onChange: (next: Keyword) => void }) => {
	const [open, setOpen] = useState(false);
	const terms = keywordTerms(step);
	const op = step.op === "and" ? "and" : "or";
	const [active, setActive] = useState(0);
	const [drafts, setDrafts] = useState<string[]>(terms.map((term) => term.text));
	const [adding, setAdding] = useState<"and" | "or">();
	const at = Math.min(active, terms.length - 1);
	const term = terms[at];
	const replace = (i: number, next: KeywordTerm) => onChange(build(terms.map((t, j) => (j === i ? next : t)), op));
	const toggle = (key: "not" | "prefix" | "exact") => {
		const next: KeywordTerm = { ...term, [key]: !term[key] };
		if (key === "prefix" && next.prefix) next.exact = false;
		if (key === "exact" && next.exact) next.prefix = false;
		replace(at, next);
	};
	const opLabel = op === "and" ? "And" : "Or";
	return (
		<Popover
			isOpen={open}
			onInteraction={(next) => {
				if (next) {
					setDrafts(terms.map((t) => t.text));
					setActive(0);
					setAdding(undefined);
				}
				setOpen(next);
			}}
			placement="left-start"
			content={
				<fieldset className="gx-xp-kw" aria-label="Edit keyword filter">
					{terms.length > 1 && (
						<div className="gx-xp-kw-terms">
							{terms.map((t, i) => (
								<span key={`${i}-${t.text}`} className="gx-xp-kw-term">
									{i > 0 && (
										<Tag minimal interactive className="gx-xp-kw-op" aria-label={`Change ${opLabel} to ${op === "and" ? "Or" : "And"}`} onClick={() => onChange(build(terms, op === "and" ? "or" : "and"))}>
											{opLabel}
										</Tag>
									)}
									<Tag minimal interactive intent={i === at ? "primary" : "none"} aria-pressed={i === at} onClick={() => setActive(i)} onRemove={() => onChange(build(terms.filter((_, j) => j !== i), op))}>
										{`${t.not ? "not " : ""}${t.text}`}
									</Tag>
								</span>
							))}
						</div>
					)}
					<InputGroup
						small
						autoFocus
						aria-label={adding ? "New keyword" : "Keyword"}
						key={adding ? `new-${adding}` : `term-${at}`}
						defaultValue={adding ? "" : (drafts[at] ?? term.text)}
						onKeyDown={(event) => {
							if (event.key !== "Enter" || event.nativeEvent.isComposing || event.keyCode === 229) return;
							const text = event.currentTarget.value.trim();
							if (!text) return;
							if (adding) {
								onChange(build([...terms, { text }], terms.length > 1 ? op : adding));
								setDrafts([...terms.map((t) => t.text), text]);
								setActive(terms.length);
								setAdding(undefined);
								return;
							}
							if (text === term.text) return;
							setDrafts(drafts.map((d, j) => (j === at ? text : d)));
							replace(at, { ...term, text });
						}}
					/>
					{!adding && (
						<>
							<HTMLSelect
								aria-label="Search in"
								value={term.property ?? ""}
								onChange={(event) => replace(at, { ...term, property: event.currentTarget.value || undefined })}
								options={[{ value: "", label: "Any property" }, ...properties.map((property) => ({ value: property.key, label: property.label }))]}
							/>
							<Switch checked={!!term.not} label="Is not" onChange={() => toggle("not")} />
							<Switch checked={!!term.prefix} label="Starts with" onChange={() => toggle("prefix")} />
							<Switch checked={!!term.exact} label="Exact" onChange={() => toggle("exact")} />
						</>
					)}
					<ButtonGroup>
						<Button size="small" text="And" active={adding === "and"} onClick={() => setAdding(adding === "and" ? undefined : "and")} />
						<Button size="small" text="Or" active={adding === "or"} onClick={() => setAdding(adding === "or" ? undefined : "or")} />
					</ButtonGroup>
				</fieldset>
			}
		>
			<button type="button" className="gx-xp-step-text gx-xp-kw-pill" aria-haspopup="dialog" aria-expanded={open}>
				{label}
			</button>
		</Popover>
	);
};
