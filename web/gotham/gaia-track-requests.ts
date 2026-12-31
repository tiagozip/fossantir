import type { TrackRequest } from "./gaia-panels";

export type TrackRequestEvent =
	| { type: "enqueue"; request: TrackRequest }
	| { type: "done"; request: TrackRequest }
	| { type: "clear" };

export const trackRequests = (queue: TrackRequest[], event: TrackRequestEvent): TrackRequest[] => {
	if (event.type === "clear") return [];
	if (event.type === "enqueue") return [...queue, event.request];
	if (queue[0] !== event.request) return queue;
	return queue.slice(1);
};
