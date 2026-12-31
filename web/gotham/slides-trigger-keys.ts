import { type KeyboardEvent, type MouseEvent, useRef } from "react";

export const useSlideTriggerKeys = <T extends HTMLElement = HTMLButtonElement>(delegated = false) => {
	const pressed = useRef<{ target: EventTarget; key: string } | null>(null);
	const blockedRelease = useRef<{ target: EventTarget } | null>(null);
	return {
		onClickCapture: delegated ? (event: MouseEvent<T>) => {
			if (event.detail !== 0 || blockedRelease.current?.target !== event.target) return;
			event.preventDefault();
			event.stopPropagation();
		} : undefined,
		onKeyDownCapture: (event: KeyboardEvent<T>) => {
			const composing = event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;
			if (event.key !== "Enter" && event.key !== " ") {
				if (composing) pressed.current = null;
				return;
			}
			const target = delegated ? event.target : event.currentTarget;
			const startedHere = pressed.current?.target === target && pressed.current.key === event.key;
			if (composing || (event.repeat && !startedHere)) {
				pressed.current = null;
				event.preventDefault();
				event.stopPropagation();
				return;
			}
			if (!event.repeat) pressed.current = { target, key: event.key };
		},
		onBlur: () => { pressed.current = null; },
		onKeyUpCapture: (event: KeyboardEvent<T>) => {
			const composing = event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;
			if (event.key !== "Enter" && event.key !== " ") {
				if (composing) pressed.current = null;
				return;
			}
			const target = delegated ? event.target : event.currentTarget;
			const startedHere = pressed.current?.target === target && pressed.current.key === event.key;
			pressed.current = null;
			if (startedHere && !composing) return;
			event.preventDefault();
			if (!delegated) {
				event.stopPropagation();
				return;
			}
			const release = { target };
			blockedRelease.current = release;
			queueMicrotask(() => {
				if (blockedRelease.current === release) blockedRelease.current = null;
			});
		},
	};
};
