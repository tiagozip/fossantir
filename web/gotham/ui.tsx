import { Button, MenuItem, type PopoverProps } from "@blueprintjs/core";
import type { IconName } from "@blueprintjs/icons";
import { getIconPaths } from "@blueprintjs/icons/lib/esm/allPaths";
import { type ItemRendererProps, MultiSelect, Suggest } from "@blueprintjs/select";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { gothamHref } from "./paths";
import { fetchMe, type Group, knownPerson, type Me, type Obj, onPeople, type Person, rememberPeople, resolvePeople, searchGroups, searchPeople } from "./api";
import { readOnly } from "./public-mode";
import "./key-release";

export const navigate = (path: string) => {
	if (readOnly) return;
	history.pushState(null, "", path);
	dispatchEvent(new PopStateEvent("popstate"));
};

export const IconFor = ({ name, size = 16, color }: { name: IconName; size?: number; color?: string }) => {
	const box = size >= 20 ? 20 : 16;
	return (
		<svg className="gx-icon" width={size} height={size} viewBox={`0 0 ${box} ${box}`} style={color ? { fill: color } : undefined} aria-hidden="true">
			{(getIconPaths(name, box) ?? []).map((d) => (
				<path key={d} d={d} fillRule="evenodd" />
			))}
		</svg>
	);
};

export const typeIcons: Record<string, { icon: IconName; color: string }> = {
	inv_people: { icon: "person", color: "#4C90F0" },
	inv_organizations: { icon: "office", color: "#C87619" },
	inv_events: { icon: "calendar", color: "#32A467" },
	tracked_assets: { icon: "cube", color: "#E76A6E" },
	airports: { icon: "airplane", color: "#BDADFF" },
	areas_of_interest: { icon: "polygon-filter", color: "#D1980B" },
	flights: { icon: "send-message", color: "#68C1EE" },
	stores: { icon: "shop", color: "#72CA9B" },
	customers: { icon: "people", color: "#4C90F0" },
	orders: { icon: "shopping-cart", color: "#C87619" },
	products: { icon: "box", color: "#32A467" },
};

export const visualOf = (apiName?: string, type?: { icon?: { name?: string; color?: string } }) =>
	(apiName ? typeIcons[apiName] : undefined) ?? {
		icon: (type?.icon?.name as IconName) ?? "cube",
		color: type?.icon?.color ?? "#8F99A8",
	};

export type Ref = { type: string; pk: string };

const KEY = "gotham.workspace";

const readRefs = (): Ref[] => {
	try {
		return JSON.parse(localStorage.getItem(KEY) ?? "[]") as Ref[];
	} catch {
		return [];
	}
};

export const sendTo = (app: string, objs: Obj[]) => {
	if (readOnly) return;
	const refs = [...readRefs(), ...objs.map((o) => ({ type: o.__apiName, pk: o.__primaryKey }))];
	const unique = refs.filter((r, i) => refs.findIndex((x) => x.type === r.type && x.pk === r.pk) === i);
	localStorage.setItem(KEY, JSON.stringify(unique));
	navigate(gothamHref(app) ?? "/");
};

export const useWorkspaceRefs = () => {
	const [refs, setRefs] = useState(() => (readOnly ? [] : readRefs()));
	useEffect(() => {
		if (readOnly) return;
		const sync = () => setRefs(readRefs());
		addEventListener("storage", sync);
		return () => removeEventListener("storage", sync);
	}, []);
	return refs;
};

export const formatValue = (value: unknown) => {
	if (value === null || value === undefined || value === "") return "—";
	if (typeof value === "object") return JSON.stringify(value);
	return String(value);
};

export const humanize = (key: string) => {
	const spaced = key.replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").trim();
	return spaced.charAt(0).toUpperCase() + spaced.slice(1);
};

export const ArtifactContext = createContext<(title: string) => void>(() => undefined);

export const useArtifactTitle = (title: string) => {
	const set = useContext(ArtifactContext);
	useEffect(() => {
		set(title);
		return () => set("");
	}, [set, title]);
};

export const runCommand = (command: string) => dispatchEvent(new CustomEvent("gotham:command", { detail: command }));

export const useCommands = (handlers: Record<string, () => void>) => {
	const ref = useRef(handlers);
	ref.current = handlers;
	useEffect(() => {
		const listen = (event: Event) => ref.current[(event as CustomEvent<string>).detail]?.();
		addEventListener("gotham:command", listen);
		return () => removeEventListener("gotham:command", listen);
	}, []);
};

export const useMe = () => {
	const [me, setMe] = useState<Me>();
	useEffect(() => {
		fetchMe()
			.then(setMe)
			.catch(() => undefined);
	}, []);
	return me;
};

export const usePeople = (keys: (string | undefined)[]) => {
	const [, setTick] = useState(0);
	const joined = [...new Set(keys.filter(Boolean))].sort().join("\n");
	useEffect(() => onPeople(() => setTick((t) => t + 1)), []);
	useEffect(() => {
		if (joined) resolvePeople(joined.split("\n"));
	}, [joined]);
	return (key?: string) => (key ? knownPerson(key) : undefined);
};

const avatarColors = ["#d99e0b", "#c87619", "#9179f2", "#72ca9b", "#4c90f0", "#f5498b", "#68c1ee", "#d1980b"];

export const colorFor = (seed: string) => avatarColors[[...seed].reduce((a, c) => a + c.charCodeAt(0), 0) % avatarColors.length];

export const initialsFor = (name: string) =>
	name
		.split(/[\s._@-]+/)
		.filter(Boolean)
		.map((w) => w[0])
		.join("")
		.slice(0, 2)
		.toUpperCase();

export const PersonAvatar = ({ person, fallback = "", size = 20 }: { person?: Person; fallback?: string; size?: number }) => {
	const label = person?.displayName ?? fallback;
	const src = readOnly ? undefined : person?.avatar ?? undefined;
	const [failed, setFailed] = useState<string>();
	const style = { width: size, height: size, background: colorFor(person?.id ?? label), fontSize: Math.round(size * 0.42) };
	if (src && failed !== src)
		return <img className="gx-avatar gx-avatar-image" src={src} alt="" title={label} width={size} height={size} style={{ width: size, height: size }} onError={() => setFailed(src)} />;
	return (
		<span className="gx-avatar" title={label} style={style}>
			{person?.initials ?? initialsFor(label || "?")}
		</span>
	);
};

type Entry = { kind: "user"; person: Person } | { kind: "group"; group: Group };

const keyOf = (e: Entry) => (e.kind === "user" ? `u:${e.person.id}` : `g:${e.group.id}`);

const useDirectory = (query: string, groups: boolean, exclude: string[] = []) => {
	const [items, setItems] = useState<Entry[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState(false);
	const [retryKey, setRetryKey] = useState(0);
	const previousAttempt = useRef(0);
	const skip = exclude.join(",");
	useEffect(() => {
		const delay = previousAttempt.current === retryKey ? 120 : 0;
		previousAttempt.current = retryKey;
		let live = true;
		setItems([]);
		setLoading(true);
		setError(false);
		const timer = setTimeout(async () => {
			const [peopleResult, groupsResult] = await Promise.allSettled([searchPeople(query, 8), groups ? searchGroups(query, 4) : Promise.resolve([] as Group[])]);
			if (!live) return;
			const found = peopleResult.status === "fulfilled" ? peopleResult.value : [];
			const teams = groupsResult.status === "fulfilled" ? groupsResult.value : [];
			rememberPeople([...found, ...teams.flatMap((g) => g.members)]);
			const hidden = new Set(skip.split(","));
			setItems([...found.filter((p) => !hidden.has(p.id)).map((person) => ({ kind: "user" as const, person })), ...teams.filter((g) => g.members.length).map((group) => ({ kind: "group" as const, group }))]);
			setError(peopleResult.status === "rejected" || groupsResult.status === "rejected");
			setLoading(false);
		}, delay);
		return () => {
			live = false;
			clearTimeout(timer);
		};
	}, [query, groups, skip, retryKey]);
	return { items, loading, error, retry: () => setRetryKey((key) => key + 1) };
};

const renderEntry = (e: Entry, { handleClick, handleFocus, modifiers, ref }: ItemRendererProps) => {
	if (!modifiers.matchesPredicate) return null;
	const common = { ref, key: keyOf(e), active: modifiers.active, disabled: modifiers.disabled, onClick: handleClick, onFocus: handleFocus, roleStructure: "listoption" as const };
	if (e.kind === "group")
		return <MenuItem {...common} icon={<IconFor name="people" size={16} />} text={e.group.name} label={`${e.group.members.length} member${e.group.members.length === 1 ? "" : "s"}`} />;
	return <MenuItem {...common} icon={<PersonAvatar person={e.person} size={20} />} text={e.person.displayName} label={e.person.username === e.person.displayName ? e.person.email : e.person.username} />;
};

const emptyState = (query: string, loading: boolean, error: boolean, retry: () => void) =>
	error ? <MenuItem roleStructure="listoption" text="Could not load people. Try again" shouldDismissPopover={false} onClick={retry} /> : <MenuItem disabled roleStructure="listoption" text={loading ? "Loading people" : query ? "No matching people" : "Type to search people"} />;

export const UserPicker = ({ value, onChange, placeholder = "Search people", ariaLabel, clearable = true, small, className, disabled, popoverProps }: { value?: string; onChange: (id: string | undefined, person?: Person) => void; placeholder?: string; ariaLabel?: string; clearable?: boolean; small?: boolean; className?: string; disabled?: boolean; popoverProps?: Partial<Omit<PopoverProps, "content" | "defaultIsOpen" | "fill" | "renderTarget">> }) => {
	const [query, setQuery] = useState("");
	const { items, loading, error, retry } = useDirectory(query, false);
	const find = usePeople([value]);
	const selected = find(value);
	const inputRef = useRef<HTMLInputElement | null>(null);
	const clearSelection = () => {
		onChange(undefined);
		inputRef.current?.focus();
	};
	return (
		<Suggest<Entry>
			className={`gx-user-picker${className ? ` ${className}` : ""}`}
			disabled={disabled}
			items={items}
			activeItem={loading || !items.length ? null : undefined}
			selectedItem={selected ? { kind: "user", person: selected } : null}
			itemRenderer={renderEntry}
			itemsEqual={(a, b) => keyOf(a) === keyOf(b)}
			inputValueRenderer={(e) => (e.kind === "user" ? e.person.displayName : e.group.name)}
			onQueryChange={setQuery}
			onItemSelect={(e) => e.kind === "user" && onChange(e.person.id, e.person)}
			noResults={emptyState(query, loading, error, retry)}
			popoverProps={{ minimal: true, placement: "bottom-start", matchTargetWidth: true, ...popoverProps }}
			inputProps={{
				inputRef,
				placeholder,
				small,
				"aria-label": ariaLabel ?? placeholder,
				onKeyDown: (event) => {
					if (!error || loading || items.length || event.key !== "Enter") return;
					event.preventDefault();
					retry();
				},
				leftElement: selected ? <PersonAvatar person={selected} size={16} /> : undefined,
				rightElement: clearable && value ? <Button variant="minimal" className="gx-plain gx-user-clear" aria-label="Clear" disabled={disabled} onClick={clearSelection}><IconFor name="cross" size={12} /></Button> : undefined,
			}}
		/>
	);
};

export const UsersInput = ({ value, onChange, placeholder = "Add people or groups", groups = true, className, popoverProps }: { value: string[]; onChange: (ids: string[]) => void; placeholder?: string; groups?: boolean; className?: string; popoverProps?: Partial<Omit<PopoverProps, "content" | "defaultIsOpen" | "fill" | "renderTarget">> }) => {
	const [query, setQuery] = useState("");
	const { items, loading, error, retry } = useDirectory(query, groups, value);
	const find = usePeople(value);
	const selected: Entry[] = value.map((id) => ({ kind: "user", person: find(id) ?? { id, username: id, displayName: id, email: "", initials: initialsFor(id) } }));
	const add = (e: Entry) => {
		const ids = e.kind === "user" ? [e.person.id] : e.group.members.map((m) => m.id);
		onChange([...new Set([...value, ...ids])]);
		setQuery("");
	};
	return (
		<MultiSelect<Entry>
			className={`gx-users-input${className ? ` ${className}` : ""}`}
			items={items}
			selectedItems={selected}
			itemRenderer={renderEntry}
			itemsEqual={(a, b) => keyOf(a) === keyOf(b)}
			tagRenderer={(e) => (e.kind === "user" ? e.person.displayName : e.group.name)}
			onItemSelect={add}
			onRemove={(e) => e.kind === "user" && onChange(value.filter((id) => id !== e.person.id))}
			onQueryChange={setQuery}
			query={query}
			noResults={emptyState(query, loading, error, retry)}
			placeholder={placeholder}
			resetOnSelect
			fill
			popoverProps={{ minimal: true, placement: "bottom-start", ...popoverProps }}
			tagInputProps={{ tagProps: { minimal: true }, inputProps: { "aria-label": placeholder, onKeyDown: (event) => {
				if (!error || loading || items.length || event.key !== "Enter") return;
				event.preventDefault();
				retry();
			} } }}
		/>
	);
};
