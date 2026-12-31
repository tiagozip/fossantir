import { useLayoutEffect, useRef } from "react";

export const MaverickOverlay = ({ number, color, caption, right, above }: { number: number; color: string; caption?: string; right: boolean; above: boolean }) => {
	const tagRef = useRef<HTMLSpanElement>(null);
	const captionRef = useRef<HTMLSpanElement>(null);
	useLayoutEffect(() => {
		const tag = tagRef.current;
		const box = tag?.closest<HTMLElement>(".gx-mv-box");
		const image = box?.closest<HTMLElement>(".gx-mv-image");
		if (!tag || !box || !image) return;
		const clamp = (value: number, max: number) => Math.max(0, Math.min(value, max));
		const position = () => {
			const imageRect = image.getBoundingClientRect();
			const boxRect = box.getBoundingClientRect();
			const x = boxRect.left - imageRect.left + box.clientLeft;
			const y = boxRect.top - imageRect.top + box.clientTop;
			const tx = clamp(x - 10, imageRect.width - tag.offsetWidth);
			const ty = clamp(y - 10, imageRect.height - tag.offsetHeight);
			tag.style.left = `${tx - x}px`;
			tag.style.top = `${ty - y}px`;
			const label = captionRef.current;
			if (!label) return;
			label.style.maxWidth = `${imageRect.width}px`;
			const w = label.getBoundingClientRect().width;
			const h = label.getBoundingClientRect().height;
			const px = right ? boxRect.right - imageRect.left - w + 1 : x - 2;
			const py = above ? boxRect.top - imageRect.top - h - 12 : boxRect.bottom - imageRect.top + 4;
			const maxX = imageRect.width - w;
			const maxY = imageRect.height - h;
			const regions = [
				[0, Math.min(maxX, tx - w - 2), 0, maxY],
				[Math.max(0, tx + tag.offsetWidth + 2), maxX, 0, maxY],
				[0, maxX, 0, Math.min(maxY, ty - h - 2)],
				[0, maxX, Math.max(0, ty + tag.offsetHeight + 2), maxY],
			].filter(([left, right, top, bottom]) => left <= right && top <= bottom);
			const candidates = regions.map(([left, right, top, bottom]) => ({ x: Math.max(left, Math.min(px, right)), y: Math.max(top, Math.min(py, bottom)) }));
			candidates.sort((a, b) => (a.x - px) ** 2 + (a.y - py) ** 2 - ((b.x - px) ** 2 + (b.y - py) ** 2));
			const point = candidates[0] ?? { x: clamp(px, maxX), y: clamp(py, maxY) };
			label.style.left = `${point.x - x}px`;
			label.style.top = `${point.y - y}px`;
		};
		position();
		const observer = new ResizeObserver(position);
		observer.observe(image);
		observer.observe(box);
		if (caption && captionRef.current) observer.observe(captionRef.current);
		return () => observer.disconnect();
	}, [caption, right, above]);
	return <><span ref={tagRef} className="gx-mv-box-tag" style={{ background: color }}>{number}</span>{caption && <span ref={captionRef} className="gx-mv-box-label">{caption}</span>}</>;
};
