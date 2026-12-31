import { Button, Spinner, TextArea } from "@blueprintjs/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchMe } from "./api";
import { IconFor, PersonAvatar, usePeople } from "./ui";

export type MapComment = { id: string; locator: string | null; content: { text: string }; createdBy: { userId: string; time: string }; lastModifiedBy: { userId: string; time: string } };

const base = (rid: string) => `/comments/api/${encodeURIComponent(rid)}/comments`;

const call = async <T,>(url: string, init?: RequestInit) => {
	const response = await fetch(url, { ...init, credentials: "same-origin", headers: { "content-type": "application/json" } });
	if (!response.ok) throw new Error(String(response.status));
	return (response.status === 204 ? undefined : await response.json()) as T;
};

export const commentLocator = (selected?: { __apiName: string; __primaryKey: string }) => (selected ? `${selected.__apiName}:${selected.__primaryKey}` : null);

export const when = (iso: string, nowMs = Date.now()) => {
	const seconds = Math.max(0, Math.round((nowMs - Date.parse(iso)) / 1000));
	if (Number.isNaN(seconds)) return "";
	if (seconds < 60) return "just now";
	if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
	if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
	return new Date(iso).toLocaleDateString();
};

type Props = { mapRid?: string; selectedLabel?: string; selectedLocator: string | null; onClose: () => void; onSave: () => void; saving: boolean };

export const CommentsPanel = ({ mapRid, selectedLabel, selectedLocator, onClose, onSave, saving }: Props) => {
	const [comments, setComments] = useState<MapComment[]>([]);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState("");
	const [draft, setDraft] = useState("");
	const [posting, setPosting] = useState(false);
	const [me, setMe] = useState<string>();
	const [onlySelected, setOnlySelected] = useState(false);
	const [retry, setRetry] = useState(0);
	const [editing, setEditing] = useState<string>();
	const [editText, setEditText] = useState("");
	const who = usePeople(comments.map((c) => c.createdBy.userId));
	const input = useRef<HTMLTextAreaElement>(null);
	const alive = useRef(0);

	useEffect(() => {
		fetchMe().then((user) => setMe(user.id)).catch(() => undefined);
	}, []);

	const load = useCallback(async () => {
		if (!mapRid) return;
		const ticket = ++alive.current;
		setLoading(true);
		setError("");
		try {
			const result = await call<{ comments: MapComment[] }>(base(mapRid));
			if (ticket === alive.current) setComments(result.comments);
		} catch {
			if (ticket === alive.current) setError("Comments could not be loaded.");
		} finally {
			if (ticket === alive.current) setLoading(false);
		}
	}, [mapRid]);

	useEffect(() => {
		setComments([]);
		setEditing(undefined);
		void load();
		return () => {
			alive.current++;
		};
	}, [load, retry]);

	const post = async () => {
		const text = draft.trim();
		if (!mapRid || !text || posting) return;
		setPosting(true);
		setError("");
		try {
			const created = await call<{ comment: MapComment }>(base(mapRid), { method: "POST", body: JSON.stringify({ content: { text, references: [] }, locator: onlySelected ? selectedLocator : null }) });
			setComments((current) => [...current, created.comment]);
			setDraft("");
			input.current?.focus();
		} catch {
			setError("Comment could not be posted.");
		} finally {
			setPosting(false);
		}
	};

	const saveEdit = async (id: string) => {
		const text = editText.trim();
		if (!mapRid || !text) return;
		try {
			const updated = await call<{ comment: MapComment }>(`${base(mapRid)}/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify({ content: { text, references: [] } }) });
			setComments((current) => current.map((c) => (c.id === id ? updated.comment : c)));
			setError("");
			setEditing(undefined);
		} catch {
			setError("Comment could not be updated.");
		}
	};

	const remove = async (id: string) => {
		if (!mapRid) return;
		try {
			await call<void>(`${base(mapRid)}/${encodeURIComponent(id)}`, { method: "DELETE" });
			setComments((current) => current.filter((c) => c.id !== id));
			setError("");
		} catch {
			setError("Comment could not be deleted.");
		}
	};

	const shown = onlySelected && selectedLocator ? comments.filter((c) => c.locator === selectedLocator) : comments;

	return (
		<aside className="gx-sel gx-comments" aria-label="Comments">
			<div className="gx-sel-head">
				<span>Comments</span>
				<span className="gx-bar-spacer" />
				<Button variant="minimal" className="gx-icon-btn" aria-label="Close comments" onClick={onClose}>
					<IconFor name="cross" />
				</Button>
			</div>
			{!mapRid ? (
				<div className="gx-sel-scroll">
					<div className="gx-sel-body gx-faint">Save this map to add comments.</div>
					<div className="gx-pad"><Button text="Save map" intent="primary" loading={saving} onClick={onSave} /></div>
				</div>
			) : (
				<>
					{selectedLocator && (
						<label className="gx-comments-scope bp6-control bp6-checkbox">
							<input type="checkbox" checked={onlySelected} onChange={(event) => setOnlySelected(event.currentTarget.checked)} />
							<span className="bp6-control-indicator" />
							<span title={selectedLabel}>Only {selectedLabel ?? "selected object"}</span>
						</label>
					)}
					<div className="gx-sel-scroll" aria-live="polite">
						{loading && <output className="gx-pad"><Spinner size={16} /> Loading comments</output>}
						{error && <div className="gx-pad" role="alert">{error} {error === "Comments could not be loaded." && <Button variant="minimal" size="small" text="Retry" onClick={(event) => {
							if (document.activeElement === event.currentTarget) input.current?.focus();
							setRetry((n) => n + 1);
						}} />}</div>}
						{!loading && !error && !shown.length && <div className="gx-sel-body gx-faint">{onlySelected ? "No comments on this object yet." : "No comments yet."}</div>}
						{shown.map((comment) => {
							const author = who(comment.createdBy.userId);
							const mine = comment.createdBy.userId === me;
							return (
								<div className="gx-comment" key={comment.id}>
									<PersonAvatar person={author} fallback={comment.createdBy.userId} size={24} />
									<div className="gx-comment-main">
										<div className="gx-comment-meta"><strong>{author?.displayName ?? comment.createdBy.userId}</strong> <span className="gx-faint">{when(comment.createdBy.time)}{comment.lastModifiedBy.time !== comment.createdBy.time ? " (edited)" : ""}</span></div>
										{comment.locator && <div className="gx-comment-ref gx-faint">{comment.locator.split(":").slice(1).join(":")}</div>}
										{editing === comment.id ? (
											<>
												<TextArea fill aria-label="Edit comment" value={editText} onChange={(event) => setEditText(event.currentTarget.value)} />
												<div className="gx-comment-actions">
													<Button size="small" intent="primary" text="Save" disabled={!editText.trim()} onClick={() => void saveEdit(comment.id)} />
													<Button size="small" variant="minimal" text="Cancel" onClick={() => setEditing(undefined)} />
												</div>
											</>
										) : (
											<div className="gx-comment-text">{comment.content.text}</div>
										)}
										{mine && editing !== comment.id && (
											<div className="gx-comment-actions">
												<Button size="small" variant="minimal" icon="edit" aria-label="Edit comment" onClick={() => { setEditing(comment.id); setEditText(comment.content.text); }} />
												<Button size="small" variant="minimal" icon="trash" aria-label="Delete comment" onClick={() => void remove(comment.id)} />
											</div>
										)}
									</div>
								</div>
							);
						})}
					</div>
					<form className="gx-comment-form" onSubmit={(event) => { event.preventDefault(); void post(); }}>
						<TextArea inputRef={input} fill aria-label="Add a comment" placeholder={onlySelected && selectedLabel ? `Comment on ${selectedLabel}` : "Add a comment"} value={draft} onChange={(event) => setDraft(event.currentTarget.value)} onKeyDown={(event) => { if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void post(); } }} />
						<Button type="submit" intent="primary" text="Comment" loading={posting} disabled={!draft.trim()} />
					</form>
				</>
			)}
		</aside>
	);
};
