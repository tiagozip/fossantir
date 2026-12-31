import { Button, InputGroup, Spinner } from "@blueprintjs/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { prefs } from "./api";
import { assetBase } from "./public-mode";

type Emoji = { char: string; name: string; group: number; keys: string; skins?: string[] };

const groups = [
	{ id: 0, label: "Smileys and emotion", icon: "😀" },
	{ id: 1, label: "People and body", icon: "👋" },
	{ id: 3, label: "Animals and nature", icon: "🐻" },
	{ id: 4, label: "Food and drink", icon: "🍔" },
	{ id: 5, label: "Travel and places", icon: "✈️" },
	{ id: 6, label: "Activities", icon: "⚽" },
	{ id: 7, label: "Objects", icon: "💡" },
	{ id: 8, label: "Symbols", icon: "❤️" },
	{ id: 9, label: "Flags", icon: "🏁" },
];

const tones = ["✋", "✋🏻", "✋🏼", "✋🏽", "✋🏾", "✋🏿"];
const COLUMNS = 9;

let dataset: Promise<Emoji[]> | undefined;

export const loadEmoji = () => {
	dataset ??= fetch(`${assetBase}/emoji.json`)
		.then((r) => {
			if (!r.ok) throw new Error(`Emoji request failed: ${r.status}`);
			return r.json() as Promise<[string, string, number, string, string[]?][]>;
		})
		.then((rows) => rows.map(([char, name, group, keys, skins]) => ({ char, name, group, keys: `${name} ${keys}`.toLowerCase(), skins })))
		.catch((e) => {
			dataset = undefined;
			throw e;
		});
	return dataset;
};

export const emojiName = async (char: string) => (await loadEmoji().catch(() => [])).find((e) => e.char === char || e.skins?.includes(char))?.name;

let recentCache: string[] | undefined;
let skinCache: number | undefined;

export const rememberEmoji = (char: string) => {
	const recent = [char, ...(recentCache ?? []).filter((c) => c !== char)].slice(0, 27);
	recentCache = recent;
	prefs.update({ emoji: { recent, skin: skinCache ?? 0 } }).catch(() => undefined);
};

export const EmojiPicker = ({ onPick }: { onPick: (emoji: string) => void }) => {
	const [all, setAll] = useState<Emoji[]>();
	const [failed, setFailed] = useState(false);
	const [query, setQuery] = useState("");
	const [recent, setRecent] = useState<string[]>(recentCache ?? []);
	const [skin, setSkin] = useState(skinCache ?? 0);
	const [cursor, setCursor] = useState(0);
	const [section, setSection] = useState(-1);
	const [loading, setLoading] = useState(true);
	const loadingRef = useRef(false);
	const skinChosenRef = useRef(false);
	const recentsLenRef = useRef(0);
	const search = useRef<HTMLInputElement>(null);
	const retry = useRef<HTMLButtonElement>(null);
	const grid = useRef<HTMLDivElement>(null);
	const scrollingToSection = useRef<number>();

	const load = () => {
		if (loadingRef.current) return;
		if (retry.current === document.activeElement) search.current?.focus();
		loadingRef.current = true;
		setLoading(true);
		loadEmoji()
			.then((rows) => {
				setFailed(false);
				setAll(rows);
			})
			.catch(() => setFailed(true))
			.finally(() => {
				loadingRef.current = false;
				setLoading(false);
			});
	};

	useEffect(() => {
		load();
		prefs.get().then((p) => {
			const nextRecent = p.emoji?.recent ?? recentCache ?? [];
			recentCache = nextRecent;
			setRecent(nextRecent);
			if (!skinChosenRef.current) {
				skinCache = p.emoji?.skin ?? skinCache ?? 0;
				setSkin(skinCache);
			}
		});
	}, []);

	const withSkin = (e: Emoji) => (skin && e.skins ? e.skins[skin - 1] : e.char);

	const browseSections = useMemo(() => {
		if (!all) return [];
		const byChar = new Map(all.map((e) => [e.char, e]));
		const recents = recent.flatMap((c) => byChar.get(c) ?? all.find((e) => e.skins?.includes(c)) ?? []);
		return [...(recents.length ? [{ id: -1, label: "Recently used", items: recents }] : []), ...groups.map((g) => ({ id: g.id, label: g.label, items: all.filter((e) => e.group === g.id) }))];
	}, [all, recent]);

	const sections = useMemo(() => {
		if (!all) return [];
		const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
		if (terms.length) return [{ id: -2, label: "Search results", items: all.filter((e) => terms.every((t) => e.keys.includes(t))).slice(0, 300) }];
		return browseSections;
	}, [all, query, browseSections]);

	const flat = useMemo(() => sections.flatMap((s) => s.items), [sections]);
	const recentsLen = browseSections[0]?.id === -1 ? browseSections[0].items.length : 0;

	useEffect(() => {
		const prev = recentsLenRef.current;
		recentsLenRef.current = recentsLen;
		if (!query.trim() && prev !== recentsLen) setCursor((c) => (c >= prev ? Math.max(0, c + recentsLen - prev) : c));
	}, [recentsLen, query]);

	const active = flat[Math.min(cursor, flat.length - 1)];

	useEffect(() => {
		grid.current?.querySelector(`[data-index="${cursor}"]`)?.scrollIntoView({ block: "nearest" });
	}, [cursor]);

	const pick = (e: Emoji) => {
		const char = withSkin(e);
		rememberEmoji(e.char);
		setRecent(recentCache ?? []);
		onPick(char);
	};

	const chooseSkin = (n: number) => {
		skinChosenRef.current = true;
		setSkin(n);
		skinCache = n;
		prefs.update({ emoji: { recent: recentCache ?? [], skin: n } }).catch(() => undefined);
	};

	const jump = (id: number) => {
		setQuery("");
		setSection(id);
		const target = browseSections.findIndex((s) => s.id === id);
		if (target >= 0 && browseSections[target].items.length) setCursor(browseSections.slice(0, target).reduce((n, s) => n + s.items.length, 0));
		scrollingToSection.current = id;
		requestAnimationFrame(() => {
			const box = grid.current;
			const head = box?.querySelector<HTMLElement>(`[data-section="${id}"]`)?.parentElement;
			if (box && head) box.scrollTop = head.offsetTop;
			requestAnimationFrame(() => {
				if (scrollingToSection.current === id) scrollingToSection.current = undefined;
			});
		});
	};

	const onKey = (e: React.KeyboardEvent) => {
		if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) {
			if (e.key === "Escape") e.stopPropagation();
			return;
		}
		if (e.target instanceof Element && e.target.closest("button")) return;
		const moves: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: COLUMNS, ArrowUp: -COLUMNS };
		const move = moves[e.key];
		if (move) {
			e.preventDefault();
			setCursor((c) => Math.max(0, Math.min(flat.length - 1, c + move)));
			return;
		}
		if (e.key === "Enter" && active) {
			e.preventDefault();
			pick(active);
		}
	};

	const onScroll = () => {
		if (scrollingToSection.current !== undefined) return;
		const box = grid.current;
		if (!box || query) return;
		const heads = [...box.querySelectorAll<HTMLElement>("[data-section]")];
		const current = heads.filter((h) => (h.parentElement?.offsetTop ?? 0) <= box.scrollTop + 4).pop();
		if (current) setSection(Number(current.dataset.section));
	};

	let index = 0;
	return (
		<div className="gx-emoji" onKeyDown={onKey} role="dialog" aria-label="Emoji picker">
			<div className="gx-emoji-tabs" role="tablist">
				{[...(recent.length ? [{ id: -1, label: "Recently used", icon: "🕘" }] : []), ...groups].map((g) => (
					<Button variant="minimal" key={g.id} role="tab" aria-selected={section === g.id} className={`gx-plain gx-emoji-tab${section === g.id ? " gx-active" : ""}`} title={g.label} aria-label={g.label} onClick={() => jump(g.id)}>
						{g.icon}
					</Button>
				))}
			</div>
			<div className="gx-emoji-search">
				<InputGroup
					inputRef={search}
					small
					autoFocus
					leftIcon="search"
					placeholder="Search emoji"
					aria-label="Search emoji"
					value={query}
					onValueChange={(v) => {
						setQuery(v);
						setCursor(0);
					}}
				/>
				<fieldset className="gx-emoji-tones" aria-label="Skin tone">
					{tones.map((t, n) => (
						<Button variant="minimal" key={t} aria-pressed={skin === n} aria-label={n ? `Skin tone ${n}` : "Default skin tone"} className={`gx-plain gx-emoji-tone${skin === n ? " gx-active" : ""}`} onClick={() => chooseSkin(n)}>
							{t}
						</Button>
					))}
				</fieldset>
			</div>
			<div className="gx-emoji-grid" ref={grid} onScroll={onScroll}>
				{!all && !failed && <Spinner size={20} className="gx-emoji-empty" />}
				{failed && (
					<div className="gx-emoji-empty gx-emoji-error" role="alert">
						<span>Emoji failed to load</span>
						<Button ref={retry} small loading={loading} text="Try again" onClick={load} />
					</div>
				)}
				{all && !flat.length && <span className="gx-emoji-empty">No emoji found</span>}
				{sections.map((s) => (
					<div key={s.id}>
						<div className="gx-emoji-head" data-section={s.id}>
							{s.label}
						</div>
						<div className="gx-emoji-cells">
							{s.items.map((e) => {
								const n = index++;
								return (
									<button
										key={`${s.id}:${e.char}`}
										type="button"
										tabIndex={-1}
										data-index={n}
										className={`gx-emoji-cell${n === cursor ? " gx-active" : ""}`}
										aria-label={e.name}
										title={e.name}
										onMouseEnter={() => setCursor(n)}
										onClick={() => pick(e)}
									>
										{withSkin(e)}
									</button>
								);
							})}
						</div>
					</div>
				))}
			</div>
			<div className="gx-emoji-foot">
				{active && (
					<>
						<span className="gx-emoji-preview">{withSkin(active)}</span>
						<span className="gx-emoji-name">{active.name}</span>
					</>
				)}
			</div>
		</div>
	);
};
