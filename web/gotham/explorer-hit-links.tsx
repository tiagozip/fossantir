import { Button, Menu, MenuItem, Popover } from "@blueprintjs/core";
import { useEffect, useRef, useState } from "react";
import { type LinkType, linkTypes, type Obj, type ObjectType, titleOf } from "./api";
import { encodePath } from "./explorer-path";
import { moveMenuFocus } from "./menu-exit";
import { IconFor, navigate, visualOf } from "./ui";

export const HitSearchAround = ({ obj, type, types }: { obj: Obj; type: ObjectType; types: ObjectType[] }) => {
	const [open, setOpen] = useState(false);
	const [state, setState] = useState<{ type: string; attempt: number; links: LinkType[] | null }>();
	const [attempt, setAttempt] = useState(0);
	const trigger = useRef<HTMLButtonElement>(null);
	const menuRef = useRef<HTMLUListElement>(null);
	const closing = useRef(false);
	const suppressedActivation = useRef(new Set<string>());
	const focusTarget = useRef<HTMLElement>();
	const focusAtClose = useRef<Element | null>();
	const links = state?.type === type.apiName && state.attempt === attempt ? state.links : undefined;

	useEffect(() => {
		if (!open) return;
		let current = true;
		linkTypes(type.apiName, true)
			.catch(() => null)
			.then((data) => {
				if (current) setState({ type: type.apiName, attempt, links: data });
			});
		return () => {
			current = false;
		};
	}, [open, type.apiName, attempt]);

	useEffect(() => {
		if (!open || closing.current) return;
		if (links === undefined) return;
		const active = document.activeElement;
		if (active !== trigger.current && active !== menuRef.current) return;
		const first = menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])');
		(first ?? menuRef.current)?.focus();
	}, [open, links]);

	const start = (link: LinkType) => {
		if (closing.current) return;
		setOpen(false);
		const path = encodePath([
			{ kind: "values", key: "__primaryKey", values: [String(obj.__primaryKey)] },
			{ kind: "link", link: link.apiName, label: link.displayName, to: link.objectTypeApiName },
		]);
		navigate(`/workspace/objectExplorer?${new URLSearchParams({ type: type.apiName, path })}`);
	};

	const title = titleOf(obj, type);

	return (
		<Popover
			isOpen={open}
			enforceFocus={false}
			portalClassName="gx-oe-around-portal"
			placement="bottom-end"
			modifiers={{ preventOverflow: { options: { altAxis: true, tether: false, padding: 8 } } }}
			onInteraction={(next, event) => {
				if (closing.current && next) return;
				if (!next && !closing.current) {
					closing.current = true;
					const source = event?.nativeEvent ?? event;
					const target = source && "target" in source && source.target instanceof Element ? source.target.closest<HTMLElement>('button, a, input, select, textarea, [tabindex]:not([tabindex="-1"])') ?? (source.target instanceof HTMLElement ? source.target : undefined) : undefined;
					focusTarget.current = source instanceof KeyboardEvent ? trigger.current ?? undefined : target;
					focusAtClose.current = document.activeElement;
				}
				setOpen(next);
			}}
			onOpening={(node) => {
				closing.current = false;
				const portal = node.closest<HTMLElement>(".gx-oe-around-portal");
				if (portal) portal.inert = false;
				const first = menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])');
				(first ?? menuRef.current)?.focus();
			}}
			onClosing={(node) => {
				const portal = node.closest<HTMLElement>(".gx-oe-around-portal");
				if (portal) portal.inert = true;
			}}
			onClosed={(node) => {
				closing.current = false;
				const portal = node.closest<HTMLElement>(".gx-oe-around-portal");
				if (portal) portal.inert = false;
				const active = document.activeElement;
				const destination = focusTarget.current;
				const atClose = focusAtClose.current;
				focusTarget.current = undefined;
				focusAtClose.current = undefined;
				if (!active || active === document.body || node.contains(active) || portal?.contains(active)) (destination ?? trigger.current)?.focus();
				else if (destination && (active === trigger.current || active === atClose)) destination.focus();
			}}
			content={
				<Menu
					ulRef={menuRef}
					tabIndex={-1}
					className="gx-oe-around-menu"
					onKeyDownCapture={(event) => {
						if (event.nativeEvent.isComposing || event.keyCode === 229 || event.nativeEvent.keyCode === 229) {
							if (event.key === "Escape" || event.key === "Enter" || event.key === " ") event.stopPropagation();
							return;
						}
						if (event.key === "Escape" || event.key === "Tab") {
							if (event.key === "Escape") {
								event.preventDefault();
								event.stopPropagation();
							}
							closing.current = true;
							const portal = event.currentTarget.closest<HTMLElement>(".gx-oe-around-portal");
							focusTarget.current = undefined;
							focusAtClose.current = undefined;
							trigger.current?.focus();
							if (portal) portal.inert = true;
							setOpen(false);
							return;
						}
						if (event.defaultPrevented || !(event.target instanceof HTMLElement) || !event.target.matches('[role="menuitem"]')) return;
						if (moveMenuFocus(event)) event.stopPropagation();
					}}
				>
					{links === undefined && <MenuItem disabled icon="refresh" text="Loading linked object types" />}
					{links === null && (
						<MenuItem
							icon="refresh"
							text="Could not load linked object types. Try again"
							shouldDismissPopover={false}
							onClick={() => {
								if (closing.current) return;
								menuRef.current?.focus();
								setAttempt((n) => n + 1);
							}}
						/>
					)}
					{links?.length === 0 && <MenuItem disabled text="No linked object types" />}
					{links?.map((link) => {
						const target = types.find((t) => t.apiName === link.objectTypeApiName);
						const v = visualOf(target?.apiName, target);
						return (
							<MenuItem
								key={link.apiName}
								icon={<IconFor name={v.icon} size={12} color={v.color} />}
								text={link.displayName}
								label={target?.pluralDisplayName ?? target?.displayName ?? link.objectTypeApiName}
								onClick={() => start(link)}
							/>
						);
					})}
				</Menu>
			}
		>
			<Button
				ref={trigger}
				size="small"
				variant="minimal"
				className="gx-oe-around"
				icon="search-around"
				endIcon="caret-down"
				text="Search around"
				aria-label={`Search around ${title}`}
				onKeyDownCapture={(event) => {
					if (event.nativeEvent.isComposing || event.keyCode === 229 || event.nativeEvent.keyCode === 229) {
						if (event.key === "Enter" || event.key === " ") {
							suppressedActivation.current.add(event.key);
							event.stopPropagation();
						}
						return;
					}
					suppressedActivation.current.delete(event.key);
					if (closing.current && (event.key === "Enter" || event.key === " ")) {
						suppressedActivation.current.add(event.key);
						event.preventDefault();
						event.stopPropagation();
					}
				}}
				onBlur={() => suppressedActivation.current.clear()}
				onKeyUpCapture={(event) => {
					const suppressed = suppressedActivation.current.delete(event.key) || event.nativeEvent.isComposing || event.keyCode === 229;
					if (!suppressed || (event.key !== "Enter" && event.key !== " ")) return;
					event.stopPropagation();
				}}
				onClickCapture={(event) => {
					if (closing.current) {
						event.preventDefault();
						event.stopPropagation();
					}
				}}
			/>
		</Popover>
	);
};
