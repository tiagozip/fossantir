export type StageChange = { stage: string; deliveredAt?: string };
type Board = { id: string; stages?: Record<string, StageChange> };

export const stageWriter = <T extends Board>(
	create: (stages: Record<string, StageChange>) => Promise<T>,
	update: (id: string, stages: Record<string, StageChange>) => Promise<T>,
	onSaved: (board: T) => void,
	onError: () => void,
	onPending: () => void = () => {},
) => {
	let board: T | undefined;
	let stages: Record<string, StageChange> = {};
	let pending: Promise<void> | undefined;
	let generation = 0;
	let sequence = 0;
	const tails = new Map<string, Promise<void>>();
	const queue = (key: string, run: () => Promise<void>) => {
		const previous = tails.get(key);
		const result = previous ? previous.then(run) : run();
		tails.set(key, result);
		void result.finally(() => {
			if (tails.get(key) === result) tails.delete(key);
		});
		return result;
	};
	return {
		open(next?: T) {
			generation++;
			sequence++;
			pending = undefined;
			board = next;
			stages = { ...(next?.stages ?? {}) };
		},
		stages: () => stages,
		change(orderId: string, change: StageChange) {
			stages = { ...stages, [orderId]: change };
			return this.save();
		},
		save() {
			const snapshot = stages;
			const version = generation;
			const writeSequence = ++sequence;
			onPending();
			const write = async (target?: string) => {
				if (version !== generation) return;
				try {
					const saved = target ? await update(target, snapshot) : await create(snapshot);
					if (version !== generation) return;
					board = saved;
					if (writeSequence === sequence) onSaved({ ...saved, stages });
				} catch {
					if (version === generation && writeSequence === sequence) onError();
				}
			};
			const run = async () => {
				if (version !== generation) return;
				const target = board?.id;
				await (target ? queue(target, () => write(target)) : write());
			};
			const result = pending ? pending.then(run) : run();
			pending = result;
			void result.finally(() => {
				if (pending === result) pending = undefined;
			});
			return result;
		},
	};
};
