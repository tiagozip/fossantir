import { useLayoutEffect, useRef } from "react";

const MIN = 104;
const MAX = 300;
const DEFAULT = 121;

const reveal = (element: HTMLElement | null) => {
	const row = element?.closest<HTMLElement>(".gx-br-cols");
	if (!element || !row || document.activeElement !== element) return;
	const grip = element.getBoundingClientRect();
	const bounds = row.getBoundingClientRect();
	if (grip.left < bounds.left + 4) row.scrollLeft += grip.left - bounds.left - 4;
	else if (grip.right > bounds.right - 4) row.scrollLeft += grip.right - bounds.right + 4;
};

export const BrowserFilterDivider = ({ width, onResize }: { width?: number; onResize: (width: number) => void }) => {
	const drag = useRef<{ pointerId: number; start: number; width: number }>();
	const endDrag = ({ pointerId }: { pointerId: number }) => {
		if (drag.current?.pointerId === pointerId) drag.current = undefined;
	};
	const divider = useRef<HTMLDivElement>(null);
	const keepVisible = useRef(false);
	useLayoutEffect(() => {
		if (!keepVisible.current) return;
		keepVisible.current = false;
		reveal(divider.current);
	});
	useLayoutEffect(() => {
		const row = divider.current?.parentElement;
		if (!row) return;
		const observer = new ResizeObserver(() => reveal(divider.current));
		observer.observe(row);
		return () => observer.disconnect();
	}, []);
	const set = (next: number) => onResize(Math.min(MAX, Math.max(MIN, next)));
	return (
		<div
			ref={divider}
			className="gx-br-resizer"
			role="separator"
			tabIndex={0}
			aria-label="Resize filters"
			aria-controls="browser-filters"
			aria-orientation="vertical"
			aria-valuemin={MIN}
			aria-valuemax={MAX}
			aria-valuenow={width ?? DEFAULT}
			onKeyDown={(e) => {
				if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
				e.preventDefault();
				const current = width ?? DEFAULT;
				const next = e.key === "Home" ? DEFAULT : e.key === "End" ? MAX : Math.min(MAX, Math.max(MIN, current + (e.key === "ArrowLeft" ? -8 : 8)));
				if (next === current) return reveal(divider.current);
				keepVisible.current = true;
				onResize(next);
			}}
			onPointerDown={(e) => {
				if (e.button !== 0 || drag.current || !e.isPrimary) return;
				e.currentTarget.setPointerCapture(e.pointerId);
				drag.current = { pointerId: e.pointerId, start: e.clientX, width: width ?? DEFAULT };
			}}
			onPointerMove={(e) => {
				if (drag.current?.pointerId === e.pointerId) set(drag.current.width + e.clientX - drag.current.start);
			}}
			onPointerUp={endDrag}
			onPointerCancel={endDrag}
			onLostPointerCapture={endDrag}
		/>
	);
};
