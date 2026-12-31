type Clip = { id: string; updatedAt?: string };

export const annotationWriter = <N, T extends Clip>(create: (notes: N[]) => Promise<T>, update: (id: string, notes: N[]) => Promise<T>, onSaved: (clip: T, selected: boolean) => void, onError: (selected: boolean) => void) => {
	type Session = { clip?: T; notes: N[]; revision: number; pending?: Promise<void>; dirty: boolean; create: (notes: N[]) => Promise<T> };
	const sessions = new Map<string, Session>();
	const drafts = new Map<string, Session>();
	const fresh = (clip?: T, notes: N[] = []): Session => ({ clip, notes, revision: 0, dirty: false, create });
	let current = fresh();
	return {
		open(next?: T, annotations: N[] = []) {
			if (!next) {
				current = fresh();
				return current.notes;
			}
			const existing = sessions.get(next.id);
			if (existing) {
				const newer = next.updatedAt && (!existing.clip?.updatedAt || Date.parse(next.updatedAt) > Date.parse(existing.clip.updatedAt));
				if (!existing.pending && !existing.dirty && newer) {
					existing.clip = next;
					existing.notes = annotations;
				}
				current = existing;
				return current.notes;
			}
			current = fresh(next, annotations);
			sessions.set(next.id, current);
			return current.notes;
		},
		openDraft(sourceId?: string) {
			current = (sourceId && drafts.get(sourceId)) || fresh();
			return current.notes;
		},
		rememberDraft(sourceId: string) {
			if (!current.clip) drafts.set(sourceId, current);
		},
		detachDraft(sourceId?: string) {
			if (sourceId && drafts.get(sourceId)?.clip) drafts.delete(sourceId);
		},
		hasUnsaved: () => [current, ...sessions.values(), ...drafts.values()].some((session) => session.dirty),
		notes: () => current.notes,
		clip: () => current.clip,
		status: () => current.pending ? "saving" : current.dirty ? "failed" : "saved",
		save(next: N[], createSnapshot?: (notes: N[]) => Promise<T>) {
			const session = current;
			if (!session.pending && !session.clip && createSnapshot) session.create = createSnapshot;
			session.notes = next;
			session.dirty = true;
			const sequence = ++session.revision;
			const run = async () => {
				try {
					const result = session.clip ? await update(session.clip.id, next) : await session.create(next);
					session.clip = result;
					sessions.set(result.id, session);
					if (sequence === session.revision) {
						for (const [sourceId, draft] of drafts) if (draft === session) drafts.delete(sourceId);
						session.dirty = false;
						onSaved(result, session === current);
					}
				} catch {
					if (sequence === session.revision) {
						if (session.clip) onSaved(session.clip, false);
						onError(session === current);
					}
				}
			};
			const result = session.pending ? session.pending.then(run) : run();
			session.pending = result;
			void result.finally(() => {
				if (session.pending === result) session.pending = undefined;
			});
			return result;
		},
	};
};
