import { type KeyboardEvent, useRef } from "react";

export const useDossierTriggerKeys = () => {
	const pressed = useRef<string>();
	return {
		onKeyDownCapture: (event: KeyboardEvent<HTMLButtonElement>) => {
			const composing = event.nativeEvent.isComposing || event.keyCode === 229;
			if (composing) pressed.current = undefined;
			if (event.key !== "Enter" && event.key !== " ") return;
			if (composing || (event.repeat && pressed.current !== event.key)) {
				pressed.current = undefined;
				event.preventDefault();
				event.stopPropagation();
				return;
			}
			if (!event.repeat) pressed.current = event.key;
		},
		onBlur: () => { pressed.current = undefined; },
		onKeyUpCapture: (event: KeyboardEvent<HTMLButtonElement>) => {
			if (event.key !== "Enter" && event.key !== " ") return;
			const startedHere = pressed.current === event.key;
			pressed.current = undefined;
			if (startedHere && !event.nativeEvent.isComposing && event.keyCode !== 229) return;
			event.preventDefault();
			event.stopPropagation();
			if (event.currentTarget === document.activeElement && event.currentTarget.classList.contains("bp6-active")) {
				event.currentTarget.blur();
				event.currentTarget.focus();
			}
		},
	};
};
