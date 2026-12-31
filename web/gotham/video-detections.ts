export type VideoDetection = {
	id: string;
	sourceId: string;
	timestamp: string;
	count: number;
	label?: string;
};

export type DetectionBin = { i: number; count: number; h: number };

export const MAX_VIDEO_DETECTION_COUNT = 1_000_000_000;

export const detectionHistogram = (detections: VideoDetection[], start: number, durationSeconds: number, binCount = 96): DetectionBin[] => {
	const durationMs = Math.max(0, durationSeconds * 1000);
	const counts = Array.from({ length: Math.max(1, binCount) }, () => 0);
	if (durationMs > 0) {
		for (const detection of detections) {
			const offset = Date.parse(detection.timestamp) - start;
			if (!Number.isFinite(offset) || offset < 0 || offset > durationMs || !Number.isSafeInteger(detection.count) || detection.count < 1 || detection.count > MAX_VIDEO_DETECTION_COUNT) continue;
			const index = Math.min(counts.length - 1, Math.floor((offset / durationMs) * counts.length));
			counts[index] += detection.count;
		}
	}
	const peak = Math.max(0, ...counts);
	return counts.map((count, i) => ({ i, count, h: peak ? Math.round((count / peak) * 70) : 0 }));
};
