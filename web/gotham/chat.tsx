import { Alert, Button, type ButtonProps, Callout, ContextMenu, Dialog, DialogBody, DialogFooter, Icon, InputGroup, Menu, MenuDivider, MenuItem, NonIdealState, Popover, Spinner, Tag, TextArea, Tooltip, mergeRefs } from "@blueprintjs/core";
import { Fragment, type MutableRefObject, type ReactNode, type Ref, useCallback, useEffect, useRef, useState } from "react";
import { type Obj, type ObjectType, objectTypes, type Person, presence, prefs, rememberPeople, type Saved, saved, searchAll, searchPeople, titleOf } from "./api";
import { sharedChatLink } from "./chat-drop";
import { ShareArtifact } from "./chat-share";
import { LinkEmbed, type Mention, openInApp, RichText, urlsIn } from "./chat-text";
import { EmojiPicker } from "./emoji-picker";
import { focusFirstItem, moveMenuFocus } from "./menu-exit";
import { IconFor, PersonAvatar, UserPicker, UsersInput, useArtifactTitle, useCommands, useMe, usePeople, visualOf } from "./ui";
import "./chat.css";
import "./chat-favorites.css";
import "./chat-drop.css";
import "./chat-multiview.css";
import "./chat-europa.css";

export type { Mention };
export type Attachment = { id?: string; name: string; size: number; type?: string; data?: string };
export type Message = Saved & {
	channel: string;
	author: string;
	text: string;
	mentions?: Mention[];
	files?: Attachment[];
	reactions?: Record<string, string[]>;
	pinned?: boolean;
	pinnedBy?: string;
	editedAt?: string;
	parentId?: string;
	replyTo?: string;
	system?: "invited" | "joined" | "left";
	subject?: string;
};
type Outgoing = { text: string; mentions: Mention[]; files: Attachment[] };

const directoryPopover: Parameters<typeof UserPicker>[0]["popoverProps"] = {
	popoverClassName: "gx-ch-directory-popover",
	modifiers: { flip: { options: { fallbackPlacements: ["top-start", "bottom-start"] } }, preventOverflow: { options: { altAxis: true, tether: false, padding: 4 } } },
};

const seeds = [
	{ name: "Private Update Channel", topic: "Weekly project updates", private: true, kind: "channel" },
	{ name: "General", topic: "Announcements and everyday discussion", private: false, kind: "channel" },
	{ name: "Facilities", topic: "Office moves, rooms and equipment", private: false, kind: "channel" },
	{ name: "Logistics", topic: "Deliveries and supplier schedules", private: true, kind: "channel" },
];

const sizeOf = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const plain = (text: string) =>
	text
		.replace(/```[a-z0-9-]*\n?/g, "")
		.replace(/[*_`]/g, "")
		.replace(/\s+/g, " ")
		.trim();
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const dayOf = (iso: string) => new Date(iso).toDateString();
const dayLabel = (iso: string) => {
	const day = new Date(iso);
	const today = new Date();
	const yesterday = new Date(Date.now() - 86400000);
	if (day.toDateString() === today.toDateString()) return "Today";
	if (day.toDateString() === yesterday.toDateString()) return "Yesterday";
	return day.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric", ...(day.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }) });
};

const post = async <T,>(path: string, body: unknown) => {
	const response = await fetch(path, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
	if (!response.ok) throw new Error(`${response.status} ${path}`);
	return response.json() as Promise<T>;
};

const overlayPanel = () => typeof window !== "undefined" && window.innerWidth <= 700;

const placeDialogFocus = (selector: string) => (node: HTMLElement) => {
	const current = document.activeElement;
	if (current && current !== document.body && !current.classList.contains("bp6-overlay-start-focus-trap") && node.contains(current)) return;
	node.querySelector<HTMLElement>(selector)?.focus();
};

const focusAlertCancel = placeDialogFocus(".bp6-alert-footer .bp6-button:not(.bp6-intent-danger)");
const focusPinnedMessages = (node: HTMLElement) => (node.querySelector<HTMLElement>(".gx-ch-pin") ?? node.querySelector<HTMLElement>(".gx-ch-pins"))?.focus({ preventScroll: true });

const DRAFTS = "gotham.chat.draft.";
const readDraft = (key: string) => {
	try {
		return localStorage.getItem(DRAFTS + key) ?? "";
	} catch {
		return "";
	}
};
const writeDraft = (key: string, value: string) => {
	try {
		if (value) localStorage.setItem(DRAFTS + key, value);
		else localStorage.removeItem(DRAFTS + key);
	} catch {}
};

const DRAFT_META = "gotham.chat.draft-meta.";
const readDraftMeta = (key: string) => {
	try {
		const value = JSON.parse(localStorage.getItem(DRAFT_META + key) ?? "{}");
		return {
			mentions: Array.isArray(value.mentions) ? (value.mentions as Mention[]) : [],
			files: Array.isArray(value.files) ? (value.files as Attachment[]).filter((file) => typeof file.id === "string") : [],
		};
	} catch {
		return { mentions: [] as Mention[], files: [] as Attachment[] };
	}
};
const writeDraftMeta = (key: string, mentions: Mention[], files: Attachment[]) => {
	try {
		if (mentions.length || files.length) localStorage.setItem(DRAFT_META + key, JSON.stringify({ mentions, files }));
		else localStorage.removeItem(DRAFT_META + key);
	} catch {}
};

const FILE_LIMIT = 8 * 1024 * 1024;
const fileUrl = (f: Attachment) => (f.id ? `/gotham/api/chat/files/${encodeURIComponent(f.id)}` : (f.data ?? ""));
const isImage = (f: Attachment) => (f.type ?? f.data?.slice(5, 11) ?? "").startsWith("image/") && f.type !== "image/svg+xml";
const playable = new Set(["video/mp4", "video/webm", "video/quicktime", "audio/mpeg", "audio/mp4", "audio/ogg", "audio/wav", "audio/webm", "audio/flac"]);
const isMedia = (f: Attachment) => Boolean(f.id && f.type && playable.has(f.type));

const uploadFiles = async (channel: string, list: File[]) => {
	const eligible = list.filter((f) => f.size > 0 && f.size <= FILE_LIMIT);
	const done = await Promise.all(
		eligible.map((f) =>
				fetch(`/gotham/api/chat/files?channel=${encodeURIComponent(channel)}&name=${encodeURIComponent(f.name || "pasted-image.png")}`, {
					method: "POST",
					credentials: "same-origin",
					headers: { "content-type": f.type || "application/octet-stream" },
					body: f,
				})
					.then((r) => (r.ok ? (r.json() as Promise<Attachment>) : undefined))
					.catch(() => undefined),
			),
	);
	return {
		uploaded: done.filter((f): f is Attachment => Boolean(f)),
		failed: eligible.filter((_file, index) => !done[index]),
		rejected: list.filter((f) => f.size === 0 || f.size > FILE_LIMIT),
	};
};

const live: { socket?: WebSocket } = {};

const jumpScrollBehavior = () => matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth";

const composing = (e: { nativeEvent: KeyboardEvent }) => e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229;

const stopComposingKeys = (e: React.KeyboardEvent<HTMLElement>) => {
	if (composing(e)) e.stopPropagation();
};

const Tip = ({ label, buttonRef, className, ...button }: ButtonProps & { label: string; buttonRef?: Ref<HTMLButtonElement>; "aria-expanded"?: boolean; "aria-haspopup"?: ButtonProps["aria-haspopup"] }) => (
	<Tooltip
		content={label}
		compact
		placement="top"
		hoverOpenDelay={400}
		openOnTargetFocus={false}
		popoverClassName="gx-ch-tooltip"
		portalClassName="gx-ch-tooltip-portal"
		disabled={button["aria-expanded"] === true}
		renderTarget={({ isOpen: _open, ref, className: _target, ...target }) => <Button {...target} {...button} ref={buttonRef ? mergeRefs(ref, buttonRef) : ref} className={className} aria-label={label} />}
	/>
);

const emojiTrigger: { node?: HTMLElement } = {};

const emojiClose = (next: boolean, e?: React.SyntheticEvent<HTMLElement>) => {
	if (next) {
		emojiTrigger.node = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
		return;
	}
	if (e?.nativeEvent instanceof KeyboardEvent && e.nativeEvent.key === "Escape") emojiTrigger.node?.focus();
};

const menuPortal = (name: string, shouldReturnFocusOnClose = true) => ({
	portalClassName: name,
	shouldReturnFocusOnClose,
	onOpening: () => {
		for (const node of document.querySelectorAll(`.${name}`)) node.removeAttribute("inert");
	},
	onClosing: () => {
		for (const node of document.querySelectorAll(`.${name}`)) node.setAttribute("inert", "");
	},
});

type UploadOutcome = Awaited<ReturnType<typeof uploadFiles>>;
const mountedComposers = new Map<string, { settle: (result: UploadOutcome) => void; progress: (count: number) => void }>();
const pendingUploads = new Map<string, number>();
const deferredUploadErrors = new Map<string, Pick<UploadOutcome, "failed" | "rejected">>();
const settleUpload = (key: string, result: UploadOutcome) => {
	const mounted = mountedComposers.get(key);
	if (mounted) return mounted.settle(result);
	if (result.uploaded.length) {
		const meta = readDraftMeta(key);
		writeDraftMeta(key, meta.mentions, [...meta.files, ...result.uploaded]);
	}
	if (result.failed.length || result.rejected.length) {
		const old = deferredUploadErrors.get(key);
		deferredUploadErrors.set(key, { failed: [...(old?.failed ?? []), ...result.failed], rejected: [...(old?.rejected ?? []), ...result.rejected] });
	}
};
const updateUploadProgress = (key: string, change: number) => {
	const count = Math.max(0, (pendingUploads.get(key) ?? 0) + change);
	if (count) pendingUploads.set(key, count);
	else pendingUploads.delete(key);
	mountedComposers.get(key)?.progress(count);
};

type ComposerProps = {
	channel: string;
	draftKey: string;
	placeholder: string;
	onSend: (out: Outgoing) => Promise<void>;
	onEditLast?: () => void;
	above?: ReactNode;
	onEscape?: () => void;
	dropTarget?: MutableRefObject<((files: File[]) => void) | undefined>;
	focusKey?: string;
};

const Composer = ({ channel, draftKey, placeholder, onSend, onEditLast, above, onEscape, dropTarget, focusKey }: ComposerProps) => {
	const [draft, setDraftState] = useState(() => readDraft(draftKey));
	const [initialMeta] = useState(() => readDraftMeta(draftKey));
	const [pending, setPending] = useState(initialMeta.mentions);
	const [files, setFiles] = useState(initialMeta.files);
	const [query, setQuery] = useState<string>();
	const [hits, setHits] = useState<{ obj: Obj; type: ObjectType }[]>([]);
	const [personHits, setPersonHits] = useState<Person[]>([]);
	const [suggestionIndex, setSuggestionIndex] = useState(0);
	const [searchState, setSearchState] = useState<"loading" | "ready" | "error">("ready");
	const [emojiOpen, setEmojiOpen] = useState(false);
	const [sending, setSending] = useState(false);
	const [uploading, setUploading] = useState(() => pendingUploads.get(draftKey) ?? 0);
	const [uploadFailed, setUploadFailed] = useState<File[]>([]);
	const [uploadRejected, setUploadRejected] = useState<string[]>([]);
	const [sendError, setSendError] = useState(false);
	const sendingRef = useRef(false);
	const input = useRef<HTMLTextAreaElement>(null);
	const picker = useRef<HTMLInputElement>(null);
	const lastPing = useRef(0);

	useEffect(() => {
		writeDraftMeta(draftKey, pending, files);
	}, [draftKey, files, pending]);

	useEffect(() => {
		if (focusKey) input.current?.focus();
	}, [focusKey]);

	const applyUpload = (result: UploadOutcome) => {
		setFiles((f) => [...f, ...result.uploaded]);
		setUploadFailed((f) => [...f, ...result.failed]);
		setUploadRejected((f) => [...f, ...result.rejected.map((file) => file.name)]);
	};
	const applyUploadRef = useRef(applyUpload);
	applyUploadRef.current = applyUpload;

	useEffect(() => {
		const mounted = { settle: (result: UploadOutcome) => applyUploadRef.current(result), progress: setUploading };
		mountedComposers.set(draftKey, mounted);
		setUploading(pendingUploads.get(draftKey) ?? 0);
		const deferred = deferredUploadErrors.get(draftKey);
		if (deferred) {
			deferredUploadErrors.delete(draftKey);
			setUploadFailed((files) => [...files, ...deferred.failed]);
			setUploadRejected((names) => [...names, ...deferred.rejected.map((file) => file.name)]);
		}
		return () => {
			if (mountedComposers.get(draftKey) === mounted) mountedComposers.delete(draftKey);
		};
	}, [draftKey]);

	const attach = async (list: File[]) => {
		if (sendingRef.current || !list.length) return;
		updateUploadProgress(draftKey, 1);
		try {
			settleUpload(draftKey, await uploadFiles(channel, list));
		} finally {
			updateUploadProgress(draftKey, -1);
		}
	};

	if (dropTarget) dropTarget.current = attach;

	useEffect(() => {
		setPersonHits([]);
		setHits([]);
		setSuggestionIndex(0);
		if (query === undefined) {
			setSearchState("ready");
			return;
		}
		setSearchState("loading");
		const request = new AbortController();
		const timer = setTimeout(async () => {
			const [people, objects] = await Promise.allSettled([searchPeople(query, 5), searchAll(query)]);
			if (request.signal.aborted) return;
			if (people.status === "fulfilled") {
				rememberPeople(people.value);
				setPersonHits(people.value);
			}
			if (objects.status === "fulfilled") setHits(objects.value.slice(0, 6));
			setSearchState(people.status === "rejected" || objects.status === "rejected" ? "error" : "ready");
		}, 150);
		return () => {
			clearTimeout(timer);
			request.abort();
		};
	}, [query]);

	const setDraft = (value: string) => {
		setDraftState(value);
		writeDraft(draftKey, value);
		if (value && Date.now() - lastPing.current > 3000) {
			lastPing.current = Date.now();
			if (live.socket?.readyState === WebSocket.OPEN) live.socket.send(JSON.stringify({ type: "typing", channel }));
			else post("/gotham/api/chat/typing", { channel }).catch(() => undefined);
		}
	};

	const updateMentionQuery = (el: HTMLTextAreaElement) => {
		const match = el.selectionStart === el.selectionEnd && el.value.slice(0, el.selectionStart).match(/(?:^|\s)@([^\s@]{0,30})$/);
		const next = match ? match[1] : undefined;
		if (next !== query) setSuggestionIndex(0);
		setQuery(next);
	};

	const insertAtCaret = (text: string) => {
		const el = input.current;
		const start = el?.selectionStart ?? draft.length;
		const end = el?.selectionEnd ?? draft.length;
		setDraft(draft.slice(0, start) + text + draft.slice(end));
		requestAnimationFrame(() => {
			el?.focus();
			el?.setSelectionRange(start + text.length, start + text.length);
		});
	};

	const insertMention = (mention: Mention) => {
		const caret = input.current?.selectionStart ?? draft.length;
		const before = draft.slice(0, caret).replace(/@[^\s@]*$/, `@${mention.title}`);
		const after = draft.slice(caret).replace(/^[^\s@]*/, "");
		const gap = /^\s/.test(after) ? "" : " ";
		setDraft(before + gap + after);
		setPending((p) => [...p, mention]);
		setQuery(undefined);
		const el = input.current;
		el?.focus();
		requestAnimationFrame(() => el?.setSelectionRange(before.length + 1, before.length + 1));
	};

	const pick = (obj: Obj, type: ObjectType) => insertMention({ type: obj.__apiName, pk: String(obj.__primaryKey), title: titleOf(obj, type) });
	const pickPerson = (p: Person) => insertMention({ type: "user", pk: p.id, title: p.displayName });
	const suggestionCount = personHits.length + hits.length;
	const selectedSuggestion = Math.min(suggestionIndex, Math.max(0, suggestionCount - 1));
	const pickSuggestion = () => {
		const person = personHits[selectedSuggestion];
		if (person) return pickPerson(person);
		const hit = hits[selectedSuggestion - personHits.length];
		if (hit) pick(hit.obj, hit.type);
	};

	const send = async () => {
		const text = draft.trim();
		if (sendingRef.current || pendingUploads.get(draftKey) || uploadFailed.length > 0 || uploadRejected.length > 0 || (!text && !files.length)) return;
		sendingRef.current = true;
		setSending(true);
		setSendError(false);
		const mentions = pending.filter((m) => text.includes(`@${m.title}`));
		const out = { text, mentions, files };
		const fromButton = document.activeElement instanceof HTMLElement && document.activeElement.closest(".gx-ch-composer") !== null && document.activeElement !== input.current;
		try {
			await onSend(out);
			setDraft("");
			setPending([]);
			setFiles([]);
			lastPing.current = 0;
		} catch {
			setSendError(true);
		} finally {
			sendingRef.current = false;
			setSending(false);
			const active = document.activeElement;
			if (fromButton && (!active || active === document.body)) requestAnimationFrame(() => input.current?.focus());
		}
	};

	const wrap = (mark: string) => {
		const el = input.current;
		if (!el) return;
		const { selectionStart: s, selectionEnd: e } = el;
		setDraft(`${draft.slice(0, s)}${mark}${draft.slice(s, e)}${mark}${draft.slice(e)}`);
		requestAnimationFrame(() => el.setSelectionRange(s + mark.length, e + mark.length));
	};

	return (
		<footer className="gx-ch-composer">
			{above}
			{sendError && <Callout compact intent="danger" role="alert">Could not send message. Try again.</Callout>}
			{uploading > 0 && <output className="gx-ch-muted">Uploading attachments…</output>}
			{uploadFailed.length > 0 && (
				<Callout compact intent="danger" role="alert">
					Could not upload {uploadFailed.map((file) => file.name).join(", ")}.{" "}
					<Button variant="minimal" disabled={sending || uploading > 0} onClick={(e) => {
						const keyboard = e.detail === 0;
						const retry = uploadFailed;
						setUploadFailed([]);
						if (keyboard) input.current?.focus();
						attach(retry);
					}}>Try again</Button>
					<Button variant="minimal" icon="cross" aria-label="Dismiss upload error" onClick={(e) => {
						if (e.detail === 0) input.current?.focus();
						setUploadFailed([]);
					}} />
				</Callout>
			)}
			{uploadRejected.length > 0 && (
				<Callout compact intent="danger" role="alert">
					Files must be non-empty and no larger than 8 MB: {uploadRejected.join(", ")}.{" "}
					<Button variant="minimal" icon="cross" aria-label="Dismiss rejected files" onClick={(e) => {
						if (e.detail === 0) input.current?.focus();
						setUploadRejected([]);
					}} />
				</Callout>
			)}
			{files.length > 0 && (
				<div className="gx-ch-pending">
					{files.map((f) => (
						<span key={f.name + f.size} className="gx-ch-chip">
							{isImage(f) ? <img src={fileUrl(f)} alt="" className="gx-ch-chip-thumb" /> : <Icon icon="document" size={12} />}
							<span className="gx-ch-chip-label" title={f.name}>{f.name}</span>
							<Button variant="minimal" small icon="cross" aria-label={`Remove ${f.name}`} disabled={sending} onClick={(e) => {
								const rest = files.filter((x) => x !== f);
								const chip = e.currentTarget.closest(".gx-ch-chip");
								const next = chip?.nextElementSibling ?? chip?.previousElementSibling;
								const target = rest.length ? next?.querySelector<HTMLElement>("button") : input.current;
								setFiles(rest);
								requestAnimationFrame(() => target?.focus());
							}} />
						</span>
					))}
				</div>
			)}
			<Popover
				minimal
				fill
				placement="top-start"
				isOpen={query !== undefined}
				popoverClassName="gx-ch-suggest-popover"
				autoFocus={false}
				enforceFocus={false}
				onInteraction={(next) => !next && setQuery(undefined)}
				content={
					<Menu className="gx-search-menu">
						{searchState === "loading" && <MenuItem disabled icon={<Spinner size={14} />} text="Searching people and objects" />}
						{searchState === "error" && <MenuItem disabled icon="warning-sign" text="Some suggestions could not be loaded" />}
						{searchState === "ready" && suggestionCount === 0 && <MenuItem disabled text="No matching people or objects" />}
						{personHits.map((p, index) => (
							<MenuItem active={index === selectedSuggestion} key={`user:${p.id}`} icon={<PersonAvatar person={p} size={18} />} text={p.displayName} label={p.username} onClick={() => pickPerson(p)} />
						))}
						{hits.map(({ obj, type }, index) => (
							<MenuItem
								active={personHits.length + index === selectedSuggestion}
								key={`${obj.__apiName}:${obj.__primaryKey}`}
								icon={<IconFor name={visualOf(type.apiName, type).icon} color={visualOf(type.apiName, type).color} />}
								text={titleOf(obj, type)}
								label={type.displayName}
								onClick={() => pick(obj, type)}
							/>
						))}
					</Menu>
				}
			>
				<div className="gx-ch-input">
					<TextArea
						inputRef={input}
						rows={1}
						autoResize
						placeholder={placeholder}
						readOnly={sending}
						aria-label="Message"
						value={draft}
						onChange={(e) => {
							setDraft(e.currentTarget.value);
							updateMentionQuery(e.currentTarget);
						}}
						onSelect={(e) => updateMentionQuery(e.currentTarget)}
						onBlur={() => setQuery(undefined)}
						onPaste={(e) => {
							const pasted = [...e.clipboardData.files];
							if (!pasted.length) return;
							e.preventDefault();
							attach(pasted);
						}}
						onKeyDown={(e) => {
							if (sendingRef.current || composing(e)) return;
							if (e.key === "Escape") {
								if (query !== undefined) return setQuery(undefined);
								onEscape?.();
								return;
							}
							if ((e.metaKey || e.ctrlKey) && (e.key === "b" || e.key === "i")) {
								e.preventDefault();
								return wrap(e.key === "b" ? "**" : "*");
							}
							if (query !== undefined && suggestionCount > 0 && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
								e.preventDefault();
								setSuggestionIndex((selectedSuggestion + (e.key === "ArrowDown" ? 1 : -1) + suggestionCount) % suggestionCount);
								return;
							}
							if (e.key === "ArrowUp" && !draft && onEditLast) {
								e.preventDefault();
								return onEditLast();
							}
							if (e.key === "Tab" && query !== undefined && !e.altKey && !e.ctrlKey && !e.metaKey) {
								if (!e.shiftKey && searchState === "ready" && suggestionCount > 0) {
									e.preventDefault();
									return pickSuggestion();
								}
								return setQuery(undefined);
							}
							if (e.key !== "Enter" || e.shiftKey) return;
							e.preventDefault();
							if (query !== undefined && searchState === "loading") return;
							if (query !== undefined && suggestionCount > 0) return pickSuggestion();
							send();
						}}
					/>
					<span className="gx-ch-input-actions">
						<Tip label="Attach a file" variant="minimal" small icon="paperclip" disabled={sending} onClick={() => picker.current?.click()} />
						<Popover
							minimal
							placement="top-end"
							isOpen={emojiOpen}
							onInteraction={(next, e) => {
								emojiClose(next, e);
								setEmojiOpen(next);
							}}
							{...menuPortal("gx-ch-composer-emoji-portal")}
							content={
								<EmojiPicker
									onPick={(e) => {
										setEmojiOpen(false);
										insertAtCaret(e);
									}}
								/>
							}
						>
							<Tip label="Insert emoji" variant="minimal" small icon="emoji" disabled={sending} active={emojiOpen} />
						</Popover>
						<Tip label="Send" variant="minimal" small icon="key-enter" disabled={sending || uploading > 0 || uploadFailed.length > 0 || uploadRejected.length > 0 || (!draft.trim() && !files.length)} onClick={send} />
					</span>
				</div>
			</Popover>
			<input
				ref={picker}
				type="file"
				multiple
				hidden
				onChange={(e) => {
					attach([...(e.target.files ?? [])]);
					e.target.value = "";
				}}
			/>
		</footer>
	);
};

type ChannelDialog = { mode: "rename" | "topic"; channel: Saved; value: string; error?: string; saving?: boolean };

export const Chat = () => {
	const params = new URLSearchParams(location.search);
	const europa = params.get("appearance") === "europa";
	const [channels, setChannels] = useState<Saved[]>();
	const [active, setActive] = useState(() => params.get("channel") ?? "");
	const [all, setAll] = useState<Message[]>([]);
	const [types, setTypes] = useState<ObjectType[]>([]);
	const self = useMe();
	const me = self?.id ?? "";
	const meRef = useRef(me);
	meRef.current = me;
	const [online, setOnline] = useState<string[]>([]);
	const [seen, setSeen] = useState<Record<string, string>>({});
	const [prefsReady, setPrefsReady] = useState(false);
	const [sideFilter, setSideFilter] = useState("");
	const [chatQuery, setChatQuery] = useState("");
	const [chatSearchAttempt, setChatSearchAttempt] = useState(0);
	const chatSearchInput = useRef<HTMLInputElement>(null);
	const [chatHits, setChatHits] = useState<{ query: string; channels: Saved[]; messages: (Message & { channelName: string | null })[] } | "loading" | "error">();
	useEffect(() => {
		const text = chatQuery.trim();
		if (!text) {
			setChatHits(undefined);
			return;
		}
		setChatHits("loading");
		const request = new AbortController();
		const timer = setTimeout(() => {
			fetch(`/gotham/api/chat/search?q=${encodeURIComponent(text)}`, { credentials: "same-origin", signal: request.signal })
				.then((response) => {
					if (!response.ok) throw new Error(String(response.status));
					return response.json();
				})
				.then((hits) => {
					if (!request.signal.aborted) setChatHits(hits);
				})
				.catch(() => {
					if (!request.signal.aborted) setChatHits("error");
				});
		}, chatSearchAttempt ? 0 : 200);
		return () => {
			clearTimeout(timer);
			request.abort();
		};
	}, [chatQuery, chatSearchAttempt]);
	const lastOutside = useRef<HTMLElement | null>(null);
	useEffect(() => {
		const track = (event: FocusEvent) => {
			const target = event.target;
			if (target instanceof HTMLElement && !target.closest(".bp6-portal") && target !== document.body) lastOutside.current = target;
		};
		document.addEventListener("focusin", track, true);
		return () => document.removeEventListener("focusin", track, true);
	}, []);
	const returnDialogFocus = () => {
		const target = lastOutside.current;
		const active = document.activeElement;
		if (!target?.isConnected) return;
		if (!active || active === document.body || active.closest(".bp6-portal")) target.focus();
	};
	const heldKeys = useRef(new Set<string>());
	useEffect(() => {
		const held = heldKeys.current;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== " " && event.key !== "Enter") return;
			if (event.target instanceof Element && event.target.closest(".bp6-popover, .bp6-overlay")) held.add(event.key);
		};
		const onKeyUp = (event: KeyboardEvent) => {
			if (held.has(event.key)) setTimeout(() => held.delete(event.key), 0);
		};
		const onClick = (event: MouseEvent) => {
			if (event.detail !== 0 || !held.size) return;
			if (!(event.target instanceof Element) || event.target.closest(".bp6-popover, .bp6-overlay")) return;
			event.preventDefault();
			event.stopImmediatePropagation();
		};
		const clear = () => held.clear();
		document.addEventListener("keydown", onKeyDown, true);
		document.addEventListener("keyup", onKeyUp, true);
		document.addEventListener("click", onClick, true);
		window.addEventListener("blur", clear);
		return () => {
			document.removeEventListener("keydown", onKeyDown, true);
			document.removeEventListener("keyup", onKeyUp, true);
			document.removeEventListener("click", onClick, true);
			window.removeEventListener("blur", clear);
		};
	}, []);
	const [filter, setFilter] = useState<string>();
	const messageSearchTrigger = useRef<HTMLButtonElement>(null);
	useCommands({ find: () => setFilter((current) => (current === undefined ? "" : current)), new: () => {
			startAdding("channel");
			setTimeout(() => document.querySelector<HTMLInputElement>(".gx-ch-new input")?.focus(), 350);
		} });
	const [adding, setAdding] = useState<"channel" | "dm">();
	const addingFocus = useRef<"channel" | "dm">(undefined);

	const [error, setError] = useState("");
	const channelRetryButton = useRef<HTMLButtonElement>(null);
	const restoreChannelRetry = useRef(false);
	useEffect(() => {
		if (!restoreChannelRetry.current || (!error && !channels)) return;
		restoreChannelRetry.current = false;
		if (error && document.activeElement === document.body) channelRetryButton.current?.focus();
	}, [channels, error]);
	const [newName, setNewName] = useState("");
	const [channelError, setChannelError] = useState("");
	const [archiveFailure, setArchiveFailure] = useState<{ channel: Saved; archived: boolean }>();
	const [deleteChannelFailure, setDeleteChannelFailure] = useState<Saved>();
	const [confirmChannel, setConfirmChannel] = useState<Saved>();
	const [visibilityFailure, setVisibilityFailure] = useState<Saved>();
	const changingVisibility = useRef(new Set<string>());
	const [deletingChannelRoom, setDeletingChannelRoom] = useState(false);
	const [leaveChannelFailure, setLeaveChannelFailure] = useState<Saved>();
	const leavingChannel = useRef(new Set<string>());
	const deletingChannel = useRef(new Set<string>());
	const archiving = useRef(new Set<string>());
	const unarchiveFocus = useRef<{ id: string; room: HTMLElement }>();
	const [creatingChannel, setCreatingChannel] = useState(false);
	const [dmFailure, setDmFailure] = useState<Person>();
	const openingDm = useRef(false);
	const addingChannel = useRef(false);
	const cancelingChannel = useRef(false);
	const [collapsed, setCollapsed] = useState(false);
	const collapseTrigger = useRef<HTMLButtonElement>(null);
	const expandTrigger = useRef<HTMLButtonElement>(null);
	const newChannelTrigger = useRef<HTMLButtonElement>(null);
	const sidebarFocus = useRef(false);
	const filesTrigger = useRef<HTMLButtonElement>(null);
	const infoTrigger = useRef<HTMLButtonElement>(null);
	const pinsTrigger = useRef<HTMLButtonElement>(null);
	const channelActionsTrigger = useRef<HTMLButtonElement>(null);
	const [multiView, setMultiView] = useState(false);
	const [multiChannels, setMultiChannels] = useState<string[]>([]);
	const multiExit = useRef<HTMLButtonElement>(null);
	const viewTrigger = useRef<HTMLButtonElement>(null);
	const restoreViewFocus = useRef(false);
	useEffect(() => {
		if (multiView || !restoreViewFocus.current) return;
		restoreViewFocus.current = false;
		if (document.activeElement === document.body) viewTrigger.current?.focus({ preventScroll: true });
	}, [multiView]);
	const dropMultiRoom = (id: string) => {
		const order = multiChannels;
		const index = order.indexOf(id);
		const neighbour = order[index + 1] ?? order[index - 1];
		setMultiChannels(order.filter((current) => current !== id));
		requestAnimationFrame(() => {
			const next = neighbour && document.querySelector<HTMLElement>(`[data-multi-remove="${neighbour}"]`);
			if (next) return next.focus();
			multiExit.current?.focus();
		});
	};
	const [open, setOpen] = useState({ favorites: true, channels: true, dms: true, archived: false });
	const [more, setMore] = useState(false);
	const [panel, setPanel] = useState<"files" | "info" | "thread" | undefined>(europa || overlayPanel() ? undefined : "files");
	const [threadId, setThreadId] = useState<string>();

	useEffect(() => {
		if (multiView || !sidebarFocus.current) return;
		sidebarFocus.current = false;
		(collapsed ? expandTrigger : collapseTrigger).current?.focus();
	}, [collapsed, multiView]);

	const [editing, setEditing] = useState<string[]>();
	const [membersSaving, setMembersSaving] = useState(false);
	const [membersError, setMembersError] = useState("");
	const membersRequest = useRef(0);
	const membersPending = useRef(false);
	const dialogPending = useRef(false);
	const [muted, setMuted] = useState<string[]>([]);
	const [muteFailure, setMuteFailure] = useState<string>();
	const muting = useRef(false);
	const favoriting = useRef(false);
	const [channelFavorites, setChannelFavorites] = useState<string[]>([]);
	const [favoriteError, setFavoriteError] = useState<string>();
	const [savingFavorite, setSavingFavorite] = useState(false);
	const [dialog, setDialog] = useState<ChannelDialog>();
	const dialogInput = useRef<HTMLInputElement>(null);
	const [editTarget, setEditTarget] = useState<{ id: string; inThread: boolean }>();
	const [editText, setEditText] = useState("");
	const editDraft = useRef("");
	const updateEditText = (value: string) => {
		editDraft.current = value;
		setEditText(value);
	};
	const [editError, setEditError] = useState("");
	const savingEdits = useRef(new Set<string>());
	const editSession = useRef(0);
	const [confirm, setConfirm] = useState<Message>();
	const [deleteError, setDeleteError] = useState("");
	const [deleting, setDeleting] = useState(false);
	const deletePending = useRef(false);
	const deleteRetryFocus = useRef(false);
	const afterDelete = useRef<string>();
	const [replyTo, setReplyTo] = useState<Message>();
	const [highlight, setHighlight] = useState<string>();
	const [target, setTarget] = useState(() => params.get("message") ?? undefined);
	const [unreadSince, setUnreadSince] = useState<string>();
	const [atBottom, setAtBottom] = useState(true);
	const [typing, setTyping] = useState<string[]>([]);
	const [dragging, setDragging] = useState<"file" | "artifact">();
	const [sharing, setSharing] = useState<{ url: string; channel: string }>();
	const [reactFor, setReactFor] = useState<string>();
	const [reactionFailure, setReactionFailure] = useState<{ message: Message; emoji: string }>();
	const reactionPending = useRef(new Set<string>());
	const [pinError, setPinError] = useState<Message>();
	const pinPending = useRef(new Set<string>());
	const [loaded, setLoaded] = useState(false);
	const [messageLoadError, setMessageLoadError] = useState(false);
	const messageRetryFocus = useRef(false);
	const messageRetryButton = useRef<HTMLButtonElement>(null);
	const messageRequest = useRef(0);
	const [pushed, setPushed] = useState(false);
	const seeded = useRef(false);
	const stream = useRef<HTMLDivElement>(null);
	const activeRef = useRef(active);
	activeRef.current = active;
	const seenRef = useRef(seen);
	seenRef.current = seen;
	const manualUnread = useRef<string>();
	const dropTarget = useRef<(files: File[]) => void>();
	const threadDrop = useRef<(files: File[]) => void>();

	const markSeen = (id: string, at = new Date().toISOString()) => {
		const next = { ...seenRef.current, [id]: at };
		seenRef.current = next;
		setSeen(next);
		prefs
			.update({ seen: next })
			.then(() => dispatchEvent(new Event("gotham:inbox")))
			.catch(() => undefined);
	};
	const seenNow = useRef(markSeen);
	seenNow.current = markSeen;
	const shownChannel = useRef<string>();

	useEffect(() => {
		prefs.get().then((p) => {
			setMuted(p.muted ?? []);
			setChannelFavorites(p.channelFavorites ?? []);
			setSeen(p.seen ?? {});
			seenRef.current = p.seen ?? {};
			setPrefsReady(true);
		});
		const ping = () =>
			presence
				.ping("chat")
				.then((list) => {
					rememberPeople(list);
					setOnline(list.map((p) => p.id));
				})
				.catch(() => undefined);
		ping();
		const timer = setInterval(ping, 20000);
		return () => clearInterval(timer);
	}, []);

	const selectRoom = useCallback((id: string) => {
		if (id !== activeRef.current) {
			const query = new URLSearchParams(location.search);
			query.set("channel", id);
			if (activeRef.current) query.delete("message");
			history.replaceState(null, "", `/workspace/gothamChatApp?${query}`);
			if (activeRef.current) setTarget(undefined);
			setDragging(undefined);
		}
		setActive(id);
	}, []);

	useEffect(() => {
		const sync = () => {
			const query = new URLSearchParams(location.search);
			const wanted = query.get("channel");
			const message = query.get("message") ?? undefined;
			if (wanted && wanted !== activeRef.current) {
				setDragging(undefined);
				setActive(wanted);
			}
			setTarget(message);
			if (!message) return;
			setMultiView(false);
			setChatQuery("");
			setFilter(undefined);
		};
		addEventListener("popstate", sync);
		return () => removeEventListener("popstate", sync);
	}, []);

	useEffect(() => {
		const swallow = (e: DragEvent) => {
			if (e.dataTransfer?.types.includes("Files")) e.preventDefault();
		};
		const clearDrag = () => setDragging(undefined);
		const finishDrop = (e: DragEvent) => {
			swallow(e);
			clearDrag();
		};
		addEventListener("dragover", swallow);
		addEventListener("drop", finishDrop);
		addEventListener("dragend", clearDrag);
		return () => {
			removeEventListener("dragover", swallow);
			removeEventListener("drop", finishDrop);
			removeEventListener("dragend", clearDrag);
		};
	}, []);

	const channel = channels?.find((c) => c.id === active);

	useEffect(() => {
		const handoff = unarchiveFocus.current;
		if (!handoff || (handoff.id === active && channel?.archived)) return;
		unarchiveFocus.current = undefined;
		if (channel?.id !== handoff.id || document.activeElement !== document.body) return;
		handoff.room.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]')?.focus({ preventScroll: true });
	}, [active, channel?.id, channel?.archived]);

	const membersOf = (c?: Saved) => (Array.isArray(c?.members) && c.members.length ? (c.members as string[]) : me ? [me] : []);
	const reactors = all.flatMap((m) => Object.values(m.reactions ?? {}).flat());
	const find = usePeople([...all.map((m) => m.author), ...reactors, ...typing, ...(channels ?? []).flatMap((c) => [...membersOf(c), String(c.createdBy ?? "")])]);
	const nameOf = (key: string, fallback = key) => find(key)?.displayName ?? fallback;
	const dmPeer = (c: Saved) => {
		const list = membersOf(c).map((m) => find(m)?.id ?? m);
		return list.find((m) => m !== me) ?? me;
	};
	const titleOfChannel = (c: Saved) => (c.kind === "dm" ? nameOf(dmPeer(c), String(c.name)) : String(c.name));
	useArtifactTitle(channel ? titleOfChannel(channel) : "Chat");

	useEffect(() => {
		objectTypes().then(setTypes).catch(() => undefined);
	}, []);

	const loadInitialChannels = useCallback(() => {
		setError("");
		saved
			.list("channels")
			.then(async (list) => {
				if (list.length || seeded.current || document.body.dataset.demo !== "1") return setChannels(list);
				seeded.current = true;
				setChannels(await Promise.all(seeds.map((s) => saved.create("channels", s))));
			})
			.catch((e) => {
				seeded.current = false;
				setError(String(e));
			});
	}, []);

	useEffect(() => {
		loadInitialChannels();
	}, [loadInitialChannels]);

	useEffect(() => {
		if (channels && (!active || !channels.some((c) => c.id === active))) selectRoom(channels.find((c) => !c.archived)?.id ?? channels[0]?.id ?? "");
	}, [channels, active, selectRoom]);

	useEffect(() => {
		if (!channels) return;
		const visible = new Set(channels.map((c) => c.id));
		setMultiChannels((ids) => (ids.every((id) => visible.has(id)) ? ids : ids.filter((id) => visible.has(id))));
	}, [channels]);

	useEffect(() => {
		if (messageLoadError && messageRetryFocus.current) {
			if (document.activeElement === document.body) messageRetryButton.current?.focus();
			messageRetryFocus.current = false;
		}
		if (messageLoadError || !loaded) return;
		messageRetryFocus.current = false;
	}, [messageLoadError, loaded]);

	const loadMessages = useCallback(async () => {
		const request = ++messageRequest.current;
		try {
			const list = await saved.list("messages");
			if (request !== messageRequest.current) return;
			setAll((list as Message[]).sort((a, b) => a.createdAt.localeCompare(b.createdAt)));
			setMessageLoadError(false);
			setLoaded(true);
		} catch {
			if (request === messageRequest.current) setMessageLoadError(true);
		}
	}, []);

	useEffect(() => {
		const loadChannels = () =>
			saved
				.list("channels")
				.then(setChannels)
				.catch(() => undefined);
		const typers = new Map<string, number>();
		const showTyping = () => {
			const now = Date.now();
			for (const [key, until] of typers) if (until < now) typers.delete(key);
			setTyping([...typers.keys()].filter((k) => k.startsWith(`${activeRef.current}:`)).map((k) => k.slice(k.indexOf(":") + 1)));
		};
		const onEvent = (event: { type: string; message?: Message; ids?: string[]; channel?: Saved | string; id?: string; user?: string; ms?: number }) => {
			const { message, ids, channel, id, user } = event;
			if (event.type === "message" && message) {
				setAll((list) => (list.some((x) => x.id === message.id) ? list.map((x) => (x.id === message.id ? message : x)) : [...list, message]));
				if (typeof message.channel === "string") typers.delete(`${message.channel}:${message.author}`);
				return showTyping();
			}
			if (event.type === "delete" && ids) return setAll((list) => list.filter((x) => !ids.includes(x.id)));
			if (event.type === "channel" && channel && typeof channel === "object") return setChannels((list) => (list?.some((x) => x.id === channel.id) ? list.map((x) => (x.id === channel.id ? channel : x)) : [...(list ?? []), channel]));
			if (event.type === "channel-removed" && id) {
				setMultiChannels((list) => list.filter((channelId) => channelId !== id));
				return setChannels((list) => list?.filter((x) => x.id !== id));
			}
			if (event.type === "typing" && typeof channel === "string" && user && user !== meRef.current) {
				typers.set(`${channel}:${user}`, Date.now() + (event.ms ?? 6000));
				showTyping();
			}
		};
		let poller: ReturnType<typeof setInterval> | undefined;
		let retry: ReturnType<typeof setTimeout> | undefined;
		let attempts = 0;
		let stopped = false;
		const startPolling = () => {
			setPushed(false);
			poller ??= setInterval(loadMessages, 4000);
		};
		const connect = () => {
			const socket = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/gotham/ws/chat`);
			socket.onmessage = (e) => {
				try {
					const event = JSON.parse(String(e.data));
					if (event.type !== "ready") return onEvent(event);
					attempts = 0;
					live.socket = socket;
					clearInterval(poller);
					poller = undefined;
					setPushed(true);
					loadMessages();
					loadChannels();
				} catch {}
			};
			socket.onclose = () => {
				if (live.socket === socket) live.socket = undefined;
				if (stopped) return;
				startPolling();
				attempts += 1;
				retry = setTimeout(connect, Math.min(30000, 1000 * 2 ** Math.min(attempts, 5)));
			};
		};
		loadMessages();
		connect();
		const sweep = setInterval(() => {
			if (live.socket?.readyState === WebSocket.OPEN) showTyping();
		}, 1000);
		return () => {
			stopped = true;
			clearInterval(poller);
			clearInterval(sweep);
			clearTimeout(retry);
			live.socket?.close();
			live.socket = undefined;
		};
	}, [loadMessages]);

	useEffect(() => {
		if (!active || !prefsReady) return;
		const query = new URLSearchParams(location.search);
		query.set("channel", active);
		history.replaceState(null, "", `/workspace/gothamChatApp?${query}`);
		setUnreadSince(seenRef.current[active]);
		setReplyTo(undefined);
		setAtBottom(true);
		seenNow.current(active);
		manualUnread.current = undefined;
		return () => {
			if (manualUnread.current !== active) seenNow.current(active);
		};
	}, [active, prefsReady]);

	useEffect(() => {
		if (!active || pushed) return;
		const request = new AbortController();
		const update = (ids: string[]) => {
			if (!request.signal.aborted && activeRef.current === active) setTyping(ids);
		};
		const poll = () =>
			fetch(`/gotham/api/chat/typing?channel=${encodeURIComponent(active)}`, { credentials: "same-origin", signal: request.signal })
				.then((r) => (r.ok ? (r.json() as Promise<{ data: string[] }>) : { data: [] }))
				.then((r) => update(r.data))
				.catch(() => update([]));
		poll();
		const timer = setInterval(poll, 2500);
		return () => {
			request.abort();
			clearInterval(timer);
			setTyping([]);
		};
	}, [active, pushed]);

	const upsert = (m: Message) => setAll((list) => (list.some((x) => x.id === m.id) ? list.map((x) => (x.id === m.id ? m : x)) : [...list, m]));

	const messages = all.filter((m) => m.channel === active);
	const top = messages.filter((m) => !m.parentId);
	const repliesOf = (id: string) => messages.filter((m) => m.parentId === id);
	const byId = (id?: string) => (id ? all.find((m) => m.id === id) : undefined);

	useEffect(() => {
		if (replyTo && loaded && !all.some((m) => m.id === replyTo.id)) setReplyTo(undefined);
	}, [all, loaded, replyTo]);
	const lastId = top.at(-1)?.id;

	const follow = useRef((_last?: string, _channel?: string) => {});
	follow.current = (last, room) => {
		const box = stream.current;
		const switched = shownChannel.current !== room;
		shownChannel.current = room;
		if (!box || !last || target) return;
		if (switched || atBottom || top.at(-1)?.author === me) box.scrollTo({ top: box.scrollHeight });
	};

	useEffect(() => follow.current(lastId, active), [lastId, active]);

	const openTarget = useRef((_id: string) => {});
	openTarget.current = (id) => {
		setTarget(undefined);
		const m = byId(id);
		if (m) jumpTo(m);
	};

	useEffect(() => {
		if (target && loaded) openTarget.current(target);
	}, [target, loaded]);

	useEffect(() => {
		if (!highlight) return;
		const frame = requestAnimationFrame(() => document.getElementById(`gx-msg-${highlight}`)?.scrollIntoView({ block: "center", behavior: jumpScrollBehavior() }));
		const timer = setTimeout(() => setHighlight(undefined), 2600);
		return () => {
			cancelAnimationFrame(frame);
			clearTimeout(timer);
		};
	}, [highlight]);

	const jumpTo = (m: Message) => {
		if (!m.parentId && filter && !m.text.toLowerCase().includes(filter.toLowerCase())) setFilter(undefined);
		if (m.channel !== active) selectRoom(m.channel);
		if (m.parentId) {
			setThreadId(m.parentId);
			setPanel("thread");
		}
		setHighlight(m.id);
	};

	const typeOf = (name: string) => types.find((t) => t.apiName === name);

	const send = async (out: Outgoing, extra: { parentId?: string; replyTo?: string } = {}) => {
		if (!active) return;
		const created = (await saved.create("messages", { channel: active, ...out, ...extra })) as Message;
		upsert(created);
		markSeen(active);
		setAtBottom(true);
	};

	const toggleReaction = async (m: Message, emoji: string) => {
		if (reactionPending.current.has(m.id)) return;
		reactionPending.current.add(m.id);
		setReactionFailure(undefined);
		const on = !(m.reactions?.[emoji] ?? []).includes(me);
		const users = m.reactions?.[emoji] ?? [];
		upsert({ ...m, reactions: { ...m.reactions, [emoji]: on ? [...users, me] : users.filter((u) => u !== me) } });
		try {
			upsert(await post<Message>(`/gotham/api/chat/messages/${m.id}/reactions`, { emoji, on }));
		} catch {
			upsert(m);
			setReactionFailure({ message: m, emoji });
		} finally {
			reactionPending.current.delete(m.id);
		}
	};

	const togglePin = async (m: Message) => {
		if (pinPending.current.has(m.id)) return;
		pinPending.current.add(m.id);
		setPinError(undefined);
		try {
			upsert(await post<Message>(`/gotham/api/chat/messages/${m.id}/pin`, { pinned: !m.pinned }));
		} catch {
			setPinError(m);
		} finally {
			pinPending.current.delete(m.id);
		}
	};

	const closeEdit = () => {
		const active = document.activeElement;
		if (active?.closest(".gx-ch-edit")) {
			active.closest(".gx-ch-thread, .gx-ch-room")?.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]')?.focus({ preventScroll: true });
		}
		editSession.current++;
		setEditTarget(undefined);
		setEditError("");
	};

	const startEdit = (m: Message, inThread = false) => {
		editSession.current++;
		setEditTarget({ id: m.id, inThread });
		updateEditText(m.text);
		setEditError("");
	};

	const saveEdit = async (m: Message) => {
		if (savingEdits.current.has(m.id)) {
			setEditError("A save is already in progress. Try again when it finishes.");
			return;
		}
		const draft = editDraft.current;
		const text = draft.trim();
		if (!text || text === m.text) return closeEdit();
		savingEdits.current.add(m.id);
		const session = editSession.current;
		setEditError("");
		try {
			upsert((await saved.update("messages", m.id, { text, mentions: (m.mentions ?? []).filter((x) => text.includes(`@${x.title}`)) })) as Message);
			if (editSession.current === session && editDraft.current === draft) closeEdit();
		} catch {
			if (editSession.current === session) setEditError("Could not save this message. Try again.");
		} finally {
			savingEdits.current.delete(m.id);
		}
	};

	const focusAfterDelete = () => {
		const selector = afterDelete.current;
		afterDelete.current = undefined;
		if (!selector) return returnDialogFocus();
		document.querySelector<HTMLElement>(selector)?.focus();
	};

	const remove = async (m: Message) => {
		if (deletePending.current) return;
		deletePending.current = true;
		deleteRetryFocus.current = document.activeElement instanceof HTMLElement && document.activeElement.closest(".bp6-alert") !== null;
		setDeleting(true);
		setDeleteError("");
		try {
			await saved.remove("messages", m.id);
			afterDelete.current = '.gx-ch-room textarea[aria-label="Message"]';
			setConfirm(undefined);
			setAll((list) => list.filter((x) => x.id !== m.id && x.parentId !== m.id));
			if (threadId === m.id) setPanel(undefined);
		} catch {
			setDeleteError("Could not delete this message. Try again.");
			if (deleteRetryFocus.current) requestAnimationFrame(() => requestAnimationFrame(() => document.querySelector<HTMLElement>(".bp6-alert-footer .bp6-intent-danger")?.focus({ preventScroll: true })));
		} finally {
			deleteRetryFocus.current = false;
			deletePending.current = false;
			setDeleting(false);
		}
	};

	const markUnread = (m: Message) => {
		const at = new Date(new Date(m.createdAt).getTime() - 1).toISOString();
		manualUnread.current = m.channel;
		markSeen(m.channel, at);
		setUnreadSince(at);
	};

	const linkTo = (m: Message) => `${location.origin}${`/workspace/gothamChatApp?channel=${m.channel}&message=${m.id}`}`;

	const openThread = (m: Message) => {
		setThreadId(m.parentId ?? m.id);
		setPanel("thread");
	};

	const addChannel = async () => {
		const name = newName.trim();
		if (addingChannel.current) return;
		if (!name) {
			setChannelError("");
			setAdding(undefined);
			return;
		}
		addingChannel.current = true;
		setCreatingChannel(true);
		setChannelError("");
		try {
			const created = await saved.create("channels", { name, topic: "", private: false, kind: "channel", members: [me] });
			setChannels((list) => (list?.some((x) => x.id === created.id) ? list : [...(list ?? []), created]));
			selectRoom(created.id);
			if (multiView) setMultiChannels((ids) => (ids.includes(created.id) ? ids : [...ids, created.id]));
			setAdding(undefined);
			setNewName("");
		} catch {
			setChannelError("Could not create channel. Try again.");
		} finally {
			addingChannel.current = false;
			setCreatingChannel(false);
		}
	};

	const openDm = async (other: Person) => {
		if (openingDm.current) return;
		const existing = channels?.find((c) => c.kind === "dm" && Array.isArray(c.members) && (c.members as string[]).includes(other.id) && (c.members as string[]).every((m) => m === me || m === other.id));
		const showDm = (id: string) => {
			selectRoom(id);
			if (multiView) setMultiChannels((ids) => (ids.includes(id) ? ids : [...ids, id]));
			setAdding(undefined);
		};
		if (existing) {
			setDmFailure(undefined);
			return showDm(existing.id);
		}
		openingDm.current = true;
		setDmFailure(undefined);
		try {
			const created = await saved.create("channels", { name: other.displayName, topic: "", private: true, kind: "dm", members: [me, other.id] });
			setChannels((list) => (list?.some((x) => x.id === created.id) ? list : [...(list ?? []), created]));
			showDm(created.id);
		} catch {
			setDmFailure(other);
		} finally {
			openingDm.current = false;
		}
	};

	const handoffActionFailureFocus = (event: React.MouseEvent<HTMLButtonElement>) => {
		if (document.activeElement !== event.currentTarget) return;
		(channelActionsTrigger.current ?? document.querySelector<HTMLElement>('[aria-label="Search channels"]'))?.focus({ preventScroll: true });
	};
	const dismissActionFailure = (event: React.MouseEvent<HTMLButtonElement>, dismiss: () => void) => {
		handoffActionFailureFocus(event);
		dismiss();
	};

	const toggleMute = async (id: string) => {
		if (muting.current) return;
		muting.current = true;
		setMuteFailure(undefined);
		const previous = muted;
		const next = previous.includes(id) ? previous.filter((x) => x !== id) : [...previous, id];
		setMuted(next);
		try {
			await prefs.update({ muted: next });
		} catch {
			setMuted(previous);
			setMuteFailure(id);
		} finally {
			muting.current = false;
		}
	};

	const updateChannel = async (c: Saved, patch: Record<string, unknown>) => {
		const next = await saved.update("channels", c.id, { ...c, ...patch });
		setChannels((list) => list?.map((x) => (x.id === c.id ? next : x)));
		return next;
	};

	const archiveChannel = async (c: Saved, archived: boolean, returnToComposer?: HTMLElement) => {
		if (archiving.current.has(c.id)) return;
		if (returnToComposer) unarchiveFocus.current = { id: c.id, room: returnToComposer };
		const keyboard = document.activeElement instanceof HTMLElement && Boolean(document.activeElement.closest(".gx-ch-channel-menu"));
		archiving.current.add(c.id);
		setArchiveFailure(undefined);
		try {
			await updateChannel(c, { archived });
			if (keyboard) setTimeout(() => {
				if (document.activeElement === document.body) (document.querySelector<HTMLElement>('[aria-label="Channel actions"]') ?? document.querySelector<HTMLElement>('[aria-label="Search channels"]'))?.focus();
			}, 350);
		} catch {
			if (unarchiveFocus.current?.id === c.id) unarchiveFocus.current = undefined;
			setArchiveFailure({ channel: c, archived });
		} finally {
			archiving.current.delete(c.id);
		}
	};

	const toggleVisibility = async (c: Saved) => {
		if (changingVisibility.current.has(c.id)) return;
		changingVisibility.current.add(c.id);
		setVisibilityFailure(undefined);
		try {
			await updateChannel(c, { private: !c.private });
		} catch {
			setVisibilityFailure(c);
		} finally {
			changingVisibility.current.delete(c.id);
		}
	};

	const startAdding = (kind: "channel" | "dm") => {
		cancelingChannel.current = false;
		setChatQuery("");
		setCollapsed(false);
		setOpen((current) => ({ ...current, [kind === "dm" ? "dms" : "channels"]: true }));
		setAdding(kind);
		addingFocus.current = kind;
	};

	const closeMembers = () => {
		membersRequest.current++;
		membersPending.current = false;
		setMembersSaving(false);
		setMembersError("");
		setEditing(undefined);
	};

	const removeChannel = async (c: Saved) => {
		if (deletingChannel.current.has(c.id)) return;
		deletingChannel.current.add(c.id);
		setDeletingChannelRoom(true);
		setDeleteChannelFailure(undefined);
		try {
			await saved.remove("channels", c.id);
			afterDelete.current = '.gx-ch-side [aria-current="page"], .gx-ch-side input[aria-label="Search channels"]';
			setMultiChannels((list) => list.filter((id) => id !== c.id));
			setChannels((list) => (list ?? []).filter((x) => x.id !== c.id));
			setConfirmChannel(undefined);
		} catch {
			setConfirmChannel(undefined);
			setDeleteChannelFailure(c);
		} finally {
			deletingChannel.current.delete(c.id);
			setDeletingChannelRoom(false);
		}
	};

	const leaveChannel = async (c: Saved) => {
		if (leavingChannel.current.has(c.id)) return;
		leavingChannel.current.add(c.id);
		setLeaveChannelFailure(undefined);
		try {
			const rest = membersOf(c).filter((m) => (find(m)?.id ?? m) !== me);
			await updateChannel(c, { members: rest });
			if (c.private) setChannels((list) => (list ?? []).filter((x) => x.id !== c.id));
		} catch {
			setLeaveChannelFailure(c);
		} finally {
			leavingChannel.current.delete(c.id);
		}
	};

	const toggleFavorite = async (id: string) => {
		if (favoriting.current) return;
		favoriting.current = true;
		setSavingFavorite(true);
		setFavoriteError(undefined);
		const previous = channelFavorites;
		const next = previous.includes(id) ? previous.filter((key) => key !== id) : [...previous, id];
		setChannelFavorites(next);
		try {
			await prefs.update({ channelFavorites: next });
		} catch {
			setChannelFavorites(previous);
			setFavoriteError(id);
		} finally {
			favoriting.current = false;
			setSavingFavorite(false);
		}
	};

	const channelMenu = (c: Saved) => (
		<Menu className="gx-ch-channel-menu" onKeyDownCapture={stopComposingKeys} onKeyDown={moveMenuFocus}>
			<MenuItem icon={channelFavorites.includes(c.id) ? "star" : "star-empty"} text={channelFavorites.includes(c.id) ? "Remove from favorites" : "Add to favorites"} disabled={!prefsReady || savingFavorite} onClick={() => toggleFavorite(c.id)} />
			{c.kind !== "dm" && <MenuItem icon="edit" text="Rename channel" onClick={() => setDialog({ mode: "rename", channel: c, value: String(c.name ?? "") })} />}
			<MenuItem icon="annotation" text="Edit topic" onClick={() => setDialog({ mode: "topic", channel: c, value: String(c.topic ?? "") })} />
			{c.kind !== "dm" && <MenuItem icon="people" text="Manage members" onClick={() => {
				selectRoom(c.id);
				setEditing(membersOf(c).map((m) => find(m)?.id ?? m));
			}} />}
			<MenuItem icon={muted.includes(c.id) ? "notifications" : "notifications-snooze"} text={muted.includes(c.id) ? "Unmute channel" : "Mute channel"} onClick={() => toggleMute(c.id)} />
			{c.kind !== "dm" && <MenuItem icon={c.private ? "globe" : "lock"} text={c.private ? "Make public" : "Make private"} onClick={() => toggleVisibility(c)} />}
			<MenuItem icon="link" text="Copy link" onClick={() => navigator.clipboard?.writeText(`${location.origin}${`/workspace/gothamChatApp?channel=${c.id}`}`)} />
			<MenuDivider />
			<MenuItem icon={c.archived ? "unarchive" : "archive"} text={c.archived ? "Unarchive channel" : "Archive channel"} onClick={() => archiveChannel(c, !c.archived)} />
			{c.kind !== "dm" && <MenuItem icon="log-out" text="Leave channel" onClick={() => leaveChannel(c)} />}
			{(c.createdBy === me || self?.isAdmin) && <MenuItem icon="trash" intent="danger" text="Delete channel" onClick={() => setConfirmChannel(c)} />}
		</Menu>
	);

	const messageMenu = (m: Message, inThread: boolean) => (
		<Menu className="gx-ch-message-menu" onKeyDownCapture={stopComposingKeys} onKeyDown={moveMenuFocus}>
			<MenuItem icon="duplicate" text="Copy text" onClick={() => navigator.clipboard?.writeText(m.text)} />
			<MenuItem icon="link" text="Copy link to message" onClick={() => navigator.clipboard?.writeText(linkTo(m))} />
			<MenuDivider />
			{!m.parentId && <MenuItem icon="comment" text="Reply in thread" onClick={() => openThread(m)} />}
			{!m.parentId && <MenuItem icon="undo" text="Quote reply" onClick={() => setReplyTo(m)} />}
			<MenuItem icon="pin" text={m.pinned ? "Unpin message" : "Pin message"} onClick={() => togglePin(m)} />
			<MenuItem icon="eye-off" text="Mark unread" onClick={() => markUnread(m)} />
			{(m.author === me || self?.isAdmin) && <MenuDivider />}
			{m.author === me && <MenuItem icon="edit" text="Edit message" onClick={() => startEdit(m, inThread)} />}
			{(m.author === me || self?.isAdmin) && <MenuItem icon="trash" intent="danger" text="Delete message" onClick={() => {
				setDeleteError("");
				setConfirm(m);
			}} />}
		</Menu>
	);

	const renderMention = (hit: Mention, key: string) => {
		if (hit.type === "user")
			return (
				<span key={key} className={`gx-ch-user-mention${hit.pk === me ? " gx-self" : ""}`}>
					@{nameOf(hit.pk, hit.title)}
				</span>
			);
		const href = `/workspace/dossier?object=${hit.type}/${encodeURIComponent(hit.pk)}`;
		return (
			<a key={key} className="gx-ch-link" href={href} onClick={(e) => openInApp(href, e)}>
				{hit.title}
			</a>
		);
	};

	const cards = (m: Message) =>
		(m.mentions ?? [])
			.filter((hit) => hit.type !== "user")
			.map((hit) => {
				const t = typeOf(hit.type);
				const v = visualOf(t?.apiName, t);
				const href = `/workspace/dossier?object=${hit.type}/${encodeURIComponent(hit.pk)}`;
				return (
					<div key={`${m.id}:${hit.type}:${hit.pk}`} className="gx-ch-card">
						<span className="gx-ch-card-icon">
							<IconFor name={v.icon} size={20} color={v.color} />
						</span>
						<div className="gx-ch-card-body">
							<a className="gx-ch-link" href={href} onClick={(e) => openInApp(href, e)}>
								{hit.title}
							</a>
							<span className="gx-ch-muted">By {nameOf(m.author)}</span>
							<b>{(t?.displayName ?? hit.type).slice(0, 2).toUpperCase()}</b>
						</div>
						<span className="gx-ch-thumb">
							<IconFor name={v.icon} size={22} color={v.color} />
						</span>
					</div>
				);
			});

	const names = (ids: string[]) => {
		const list = ids.map((id) => (id === me ? "You" : nameOf(id)));
		return list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list.at(-1)}` : (list[0] ?? "");
	};

	const reactionRow = (m: Message) => {
		const entries = Object.entries(m.reactions ?? {}).filter(([, users]) => users.length);
		if (!entries.length) return null;
		return (
			<div className="gx-ch-reactions">
				{entries.map(([emoji, users]) => (
					<Tooltip key={emoji} content={`${names(users)} reacted with ${emoji}`} placement="top" hoverOpenDelay={300} popoverClassName="gx-ch-tooltip">
						<Button variant="minimal" className={`gx-plain gx-ch-reaction${users.includes(me) ? " gx-active" : ""}`} aria-pressed={users.includes(me)} aria-label={`${emoji} ${users.length}`} onClick={(e) => {
							if (users.length === 1 && users[0] === me) {
								const row = e.currentTarget.closest(".gx-ch-reactions");
								const chips = [...(row?.querySelectorAll<HTMLElement>(".gx-ch-reaction") ?? [])];
								const at = chips.indexOf(e.currentTarget);
								const article = e.currentTarget.closest("article");
								const siblings = chips.filter((c) => c !== e.currentTarget && !c.classList.contains("gx-ch-reaction-add"));
								requestAnimationFrame(() => {
									if (document.activeElement !== document.body && document.activeElement?.isConnected) return;
									const target = siblings.find((c) => c.isConnected && chips.indexOf(c) >= at) ?? siblings.findLast((c) => c.isConnected) ?? article?.querySelector<HTMLElement>('.gx-ch-actions [aria-label="Add reaction"]');
									target?.focus();
								});
							}
							toggleReaction(m, emoji);
						}}>
							<span className="gx-ch-reaction-emoji">{emoji}</span>
							<span>{users.length}</span>
						</Button>
					</Tooltip>
				))}
				<Popover
					minimal
					placement="top-start"
					isOpen={reactFor === `chip:${m.id}`}
					onInteraction={(next, e) => {
						emojiClose(next, e);
						setReactFor(next ? `chip:${m.id}` : undefined);
					}}
					{...menuPortal("gx-ch-chip-emoji-portal")}
					content={
						<EmojiPicker
							onPick={(e) => {
								setReactFor(undefined);
								toggleReaction(m, e);
							}}
						/>
					}
				>
					<Button variant="minimal" className="gx-plain gx-ch-reaction gx-ch-reaction-add" aria-label="Add reaction">
						<IconFor name="emoji" size={14} />
					</Button>
				</Popover>
			</div>
		);
	};

	const threadSummary = (m: Message) => {
		const replies = repliesOf(m.id);
		if (!replies.length) return null;
		const authors = [...new Set(replies.map((r) => r.author))].slice(0, 4);
		return (
			<Button variant="minimal" className="gx-plain gx-ch-thread-link" onClick={() => openThread(m)}>
				<span className="gx-ch-thread-avatars">
					{authors.map((a) => (
						<PersonAvatar key={a} person={find(a)} fallback={a} size={18} />
					))}
				</span>
				<span className="gx-ch-link">
					{replies.length} {replies.length === 1 ? "reply" : "replies"}
				</span>
				<span className="gx-ch-muted">Last reply {timeOf(replies.at(-1)?.createdAt ?? m.createdAt)}</span>
			</Button>
		);
	};

	const quote = (m: Message) => {
		const target = byId(m.replyTo);
		return (
			<Button variant="minimal" className="gx-plain gx-ch-quote" onClick={() => target && jumpTo(target)} disabled={!target}>
				{target ? (
					<>
						<b>{nameOf(target.author)}</b>
						<span>{plain(target.text).slice(0, 200) || "Attachment"}</span>
					</>
				) : (
					<span className="gx-ch-muted">Original message was deleted</span>
				)}
			</Button>
		);
	};

	const renderMessage = (m: Message, inThread = false, grouped = false) => {
		const mine = m.author === me;
		const isEditing = editTarget?.id === m.id && editTarget.inThread === inThread;
		const images = (m.files ?? []).filter(isImage);
		const media = (m.files ?? []).filter(isMedia);
		const others = (m.files ?? []).filter((f) => !isImage(f) && !isMedia(f));
		return (
			<ContextMenu key={m.id} content={messageMenu(m, inThread)} popoverProps={{ onOpened: focusFirstItem, popoverClassName: "gx-ch-context-menu" }} className="gx-ch-msg-wrap">
				<article id={inThread ? undefined : `gx-msg-${m.id}`} className={`gx-ch-msg${grouped ? " gx-ch-grouped" : ""}${highlight === m.id ? " gx-highlight" : ""}${m.pinned ? " gx-pinned" : ""}${reactFor === `bar:${m.id}` ? " gx-hovered" : ""}`} data-thread-id={inThread ? m.id : undefined}>
					{grouped ? (
						<time className="gx-ch-gutter-time" dateTime={new Date(m.createdAt).toISOString()}>
							{timeOf(m.createdAt)}
						</time>
					) : (
						<PersonAvatar person={find(m.author)} fallback={m.author} size={18} />
					)}
					<div className="gx-ch-body">
						{m.replyTo && quote(m)}
						<div className="gx-ch-meta" hidden={grouped && !m.editedAt && !m.pinned}>
							{!grouped && <b>{nameOf(m.author)}</b>}
							{!grouped && <span className="gx-ch-muted">{timeOf(m.createdAt)}</span>}
							{m.editedAt && (
								<span className="gx-ch-muted gx-ch-edited" title={`Edited ${new Date(m.editedAt).toLocaleString()}`}>
									(edited)
								</span>
							)}
							{m.pinned && (
								<span className="gx-ch-pin-tag" title={m.pinnedBy ? `Pinned by ${nameOf(m.pinnedBy)}` : "Pinned"}>
									<Icon icon="pin" size={11} />
									Pinned
								</span>
							)}
						</div>
						{isEditing ? (
							<div className="gx-ch-edit">
								<TextArea
									autoFocus
									autoResize
									fill
									value={editText}
									aria-label="Edit message"
									onChange={(e) => updateEditText(e.target.value)}
									onKeyDown={(e) => {
										if (composing(e)) return;
										if (e.key === "Escape") closeEdit();
										if (e.key === "Enter" && !e.shiftKey) {
											e.preventDefault();
											saveEdit(m);
										}
									}}
								/>
								<span className="gx-ch-muted">
									Escape to <Button variant="minimal" className="gx-plain gx-ch-textbtn" onClick={closeEdit}>cancel</Button>, Enter to <Button variant="minimal" className="gx-plain gx-ch-textbtn" onClick={() => saveEdit(m)}>save</Button>
								</span>
								{editError && <span className="gx-ch-edit-error" role="alert">{editError}</span>}
							</div>
						) : (
							m.text && (
								<div className="gx-ch-text">
									<RichText text={m.text} mentions={m.mentions ?? []} renderMention={renderMention} />
								</div>
							)
						)}
						{images.length > 0 && (
							<div className="gx-ch-images">
								{images.map((f) => (
									<a key={f.id ?? f.name + f.size} href={fileUrl(f)} download={f.name} className="gx-ch-image" title={`${f.name} (${sizeOf(f.size)})`}>
										<img src={fileUrl(f)} alt={f.name} />
									</a>
								))}
							</div>
						)}
						{media.map((f) => (
							<figure key={f.id ?? f.name} className="gx-ch-media">
								{f.type?.startsWith("video/") ? <video controls preload="metadata" src={fileUrl(f)}><track kind="captions" /></video> : <audio controls preload="metadata" src={fileUrl(f)}><track kind="captions" /></audio>}
								<figcaption>
									<a href={fileUrl(f)} download={f.name}>
										{f.name}
									</a>
									<span className="gx-muted">{sizeOf(f.size)}</span>
								</figcaption>
							</figure>
						))}
						{others.map((f) => (
							<a key={f.id ?? f.name} className="gx-ch-download" href={fileUrl(f)} download={f.name}>
								<Icon icon="download" size={12} />
								<span className="gx-ch-download-label" title={`${f.name} (${sizeOf(f.size)})`}>Download {f.name} ({sizeOf(f.size)})</span>
							</a>
						))}
						{cards(m)}
						{urlsIn(m.text).map((u) => (
							<LinkEmbed key={u} url={u} />
						))}
						{reactionRow(m)}
						{!inThread && threadSummary(m)}
					</div>
					<div className="gx-ch-actions" role="toolbar" aria-label="Message actions">
						<Popover
							minimal
							placement="left-start"
							isOpen={reactFor === `bar:${m.id}`}
							onInteraction={(next, e) => {
								emojiClose(next, e);
								setReactFor(next ? `bar:${m.id}` : undefined);
							}}
							{...menuPortal("gx-ch-bar-emoji-portal")}
							content={
								<EmojiPicker
									onPick={(e) => {
										setReactFor(undefined);
										toggleReaction(m, e);
									}}
								/>
							}
						>
							<Tooltip content="Add reaction" placement="top" hoverOpenDelay={400} popoverClassName="gx-ch-tooltip">
								<Button variant="minimal" small icon="emoji" aria-label="Add reaction" />
							</Tooltip>
						</Popover>
						{!m.parentId && (
							<Tooltip content="Quote reply" placement="top" hoverOpenDelay={400} popoverClassName="gx-ch-tooltip">
								<Button variant="minimal" small icon="undo" aria-label="Quote reply" onClick={() => setReplyTo(m)} />
							</Tooltip>
						)}
						{!inThread && (
							<Tooltip content="Reply in thread" placement="top" hoverOpenDelay={400} popoverClassName="gx-ch-tooltip">
								<Button variant="minimal" small icon="comment" aria-label="Reply in thread" onClick={() => openThread(m)} />
							</Tooltip>
						)}
						{mine && (
							<Tooltip content="Edit" placement="top" hoverOpenDelay={400} popoverClassName="gx-ch-tooltip">
								<Button variant="minimal" small icon="edit" aria-label="Edit message" onClick={() => startEdit(m, inThread)} />
							</Tooltip>
						)}
						<Popover minimal placement="bottom-end" modifiers={{ flip: { options: { fallbackPlacements: ["top-end", "bottom-end"] } }, preventOverflow: { options: { altAxis: true, tether: false, padding: 4 } } }} onOpened={focusFirstItem} content={messageMenu(m, inThread)} {...menuPortal("gx-ch-message-menu-portal")}>
							<Button variant="minimal" small icon="more" aria-label="More actions" />
						</Popover>
					</div>
				</article>
			</ContextMenu>
		);
	};

	if (error) return (
		<Callout intent="danger" role="alert" className="gx-pad gx-ch-initial-error" title="Chat failed to load">
			<p>{error}</p>
			<Button ref={channelRetryButton} text="Try again" onClick={(event) => {
				restoreChannelRetry.current = document.activeElement === event.currentTarget;
				loadInitialChannels();
			}} />
		</Callout>
	);
	if (!channels) return <Spinner size={24} className="gx-pad gx-ch-spinner" role="status" aria-label="Loading channels" />;

	const needle = sideFilter.trim().toLowerCase();
	const match = (c: Saved) => !needle || titleOfChannel(c).toLowerCase().includes(needle);
	const available = channels.filter((c) => !c.archived && match(c));
	const favorites = available.filter((c) => channelFavorites.includes(c.id));
	const rooms = available.filter((c) => c.kind !== "dm" && !channelFavorites.includes(c.id));
	const dms = available.filter((c) => c.kind === "dm" && !channelFavorites.includes(c.id));
	const archived = channels.filter((c) => c.archived && match(c));
	const shownRooms = more || needle ? rooms : rooms.slice(0, 5);
	const unread = (c: Saved) => (c.id === active || muted.includes(c.id) ? 0 : all.filter((m) => m.channel === c.id && !m.parentId && !m.system && (find(m.author)?.id ?? m.author) !== me && m.createdAt > (seen[c.id] ?? "")).length);
	const shared = messages.flatMap((m) => (m.files ?? []).map((f) => ({ ...f, by: m.author, key: `${m.id}:${f.id ?? f.name}` })));
	const members = membersOf(channel);
	const lower = filter?.toLowerCase() ?? "";
	const shown = top.filter((m) => !lower || m.text.toLowerCase().includes(lower));
	const pinned = messages.filter((m) => m.pinned);
	const firstUnread = unreadSince !== undefined ? shown.find((m) => m.createdAt > unreadSince && !m.system && m.author !== me)?.id : undefined;
	const thread = threadId ? byId(threadId) : undefined;
	const acceptsThreadFiles = panel === "thread" && thread?.channel === active && !channel?.archived;

	const choose = (c: Saved) => {
		if (multiView) {
			setMultiChannels((ids) => ids.includes(c.id) ? ids.filter((id) => id !== c.id) : [...ids, c.id]);
			return;
		}
		if (c.id !== active && panel === "thread") {
			setPanel(undefined);
			setThreadId(undefined);
		}
		selectRoom(c.id);
		setFilter(undefined);
	};

	const openHit = (channelId: string, messageId?: string) => {
		setChatQuery("");
		setMultiView(false);
		selectRoom(channelId);
		setTarget(messageId);
		setFilter(undefined);
		requestAnimationFrame(() => requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('.gx-ch-room textarea[aria-label="Message"]')?.focus({ preventScroll: true })));
	};

	const chatResults = () => {
		if (chatHits === "loading" || !chatHits) return <output className="gx-ch-side-empty">Searching Chat...</output>;
		if (chatHits === "error") return (
			<Callout className="gx-ch-new" compact intent="danger" role="alert">
				Could not search Chat.{" "}
				<Button variant="minimal" className="gx-plain gx-ch-textbtn" text="Try again" onClick={(event) => {
					if (event.detail === 0) chatSearchInput.current?.focus({ preventScroll: true });
					setChatHits("loading");
					setChatSearchAttempt((attempt) => attempt + 1);
				}} />
			</Callout>
		);
		if (!chatHits.channels.length && !chatHits.messages.length) return <output className="gx-ch-side-empty">No results for "{chatHits.query}"</output>;
		return (
			<>
				{chatHits.channels.length > 0 && (
					<div className="gx-ch-section">
						<div className="gx-ch-section-head"><span className="gx-ch-hit-label">Channels</span></div>
						{chatHits.channels.map((c) => (
							<Button key={c.id} variant="minimal" className="gx-plain gx-ch-row gx-ch-hit" onClick={() => openHit(c.id)}>
								{c.kind === "dm" ? <Icon icon="person" size={14} className="gx-ch-row-icon" /> : <Icon icon={c.private ? "lock" : "globe"} size={14} className="gx-ch-row-icon" />}
								<span className="gx-ch-row-name" title={titleOfChannel(c)}>{titleOfChannel(c)}</span>
							</Button>
						))}
					</div>
				)}
				{chatHits.messages.length > 0 && (
					<div className="gx-ch-section">
						<div className="gx-ch-section-head"><span className="gx-ch-hit-label">Messages</span></div>
						{chatHits.messages.map((m) => (
							<Button key={m.id} variant="minimal" className="gx-plain gx-ch-row gx-ch-hit gx-ch-hit-message" onClick={() => openHit(m.channel, m.id)}>
								<span className="gx-ch-hit-text">
									<span className="gx-ch-hit-meta">{m.channelName ?? "Channel"} · {nameOf(m.author)} · {dayLabel(m.createdAt)}</span>
									<span className="gx-ch-hit-snippet">{plain(m.text)}</span>
								</span>
							</Button>
						))}
					</div>
				)}
			</>
		);
	};

	const row = (c: Saved) => {
		const n = unread(c);
		return (
			<ContextMenu key={c.id} content={channelMenu(c)} popoverProps={{ onOpened: focusFirstItem, popoverClassName: "gx-ch-context-menu" }}>
				<Button variant="minimal" className={`gx-plain gx-ch-row${(multiView ? multiChannels.includes(c.id) : c.id === active) ? " gx-active" : ""}${n > 0 ? " gx-unread" : ""}`} aria-current={!multiView && c.id === active ? "page" : undefined} aria-pressed={multiView ? multiChannels.includes(c.id) : undefined} onClick={() => choose(c)}>
					{c.kind === "dm" ? <span className={`gx-ch-presence${online.includes(dmPeer(c)) ? " gx-online" : ""}`} /> : <Icon icon={c.archived ? "archive" : c.private ? "lock" : "globe"} size={14} className="gx-ch-row-icon" />}
					{multiView && <Icon icon={multiChannels.includes(c.id) ? "tick-circle" : "circle"} size={12} />}
					<span className="gx-ch-row-name" title={titleOfChannel(c)}>{titleOfChannel(c)}</span>
					{n > 0 && <span className="gx-ch-badge">{n}</span>}
				</Button>
			</ContextMenu>
		);
	};

	const section = (key: "favorites" | "channels" | "dms" | "archived", label: string, kind: "channel" | "dm" | undefined, list: Saved[]) => (
		<div className={`gx-ch-section${key === "favorites" ? " gx-ch-favorites" : ""}`}>
			<div className="gx-ch-section-head">
				<Button variant="minimal" className="gx-plain gx-ch-section-toggle" aria-expanded={open[key]} onClick={() => setOpen({ ...open, [key]: !open[key] })}>
					<Icon icon={open[key] ? "chevron-down" : "chevron-right"} size={16} className="gx-ch-section-chevron" />
					<Icon icon={key === "favorites" ? "star" : key === "channels" ? "people" : key === "dms" ? "person" : "archive"} size={16} />
					{label}
				</Button>
				{kind && <Tip label={`New ${kind === "dm" ? "direct message" : "channel"}`} buttonRef={kind === "channel" ? newChannelTrigger : undefined} variant="minimal" small icon="plus" onClick={() => startAdding(kind)} />}
			</div>
			{adding === kind && kind === "dm" && (
				<div className="gx-ch-new" onKeyDownCapture={stopComposingKeys}>
					<UserPicker small placeholder="Message a person" popoverProps={directoryPopover} clearable={false} onChange={(_id, p) => p && openDm(p)} />
					{dmFailure && (
						<Callout compact intent="danger" role="alert">
							Could not start message with {dmFailure.displayName}.{" "}
							<Button variant="minimal" className="gx-plain gx-ch-textbtn" onClick={(event) => {
								if (document.activeElement === event.currentTarget) event.currentTarget.closest(".gx-ch-new")?.querySelector<HTMLInputElement>('input[aria-label="Message a person"]')?.focus({ preventScroll: true });
								openDm(dmFailure);
							}}>
								Try again
							</Button>
						</Callout>
					)}
				</div>
			)}
			{adding === kind && kind === "channel" && (
				<div className="gx-ch-new">
					<InputGroup
						small
						autoFocus
						readOnly={creatingChannel}
						placeholder="Channel name"
						aria-label="New channel name"
						value={newName}
						onValueChange={(value) => {
							setNewName(value);
							setChannelError("");
						}}
						onBlur={() => {
							if (!cancelingChannel.current && newName.trim() && !channelError) addChannel();
						}}
						onKeyDown={(e) => {
							if (composing(e) || addingChannel.current) return;
							if (e.key === "Enter") addChannel();
							if (e.key === "Escape") {
								cancelingChannel.current = true;
								newChannelTrigger.current?.focus({ preventScroll: true });
								setNewName("");
								setChannelError("");
								setAdding(undefined);
							}
						}}
					/>
					{channelError && <Callout compact intent="danger" role="alert">{channelError}</Callout>}
				</div>
			)}
			{open[key] && list.map(row)}
		</div>
	);

	const europaTyping = params.get("appearance") === "europa";
	const typingLine = typing.length > 0 && (
		<output className={`gx-ch-typing${europaTyping ? " gx-ch-typing-europa" : ""}`}>
			{europaTyping && <PersonAvatar person={find(typing[0])} fallback={nameOf(typing[0])} size={24} />}
			<span className="gx-ch-typing-dots" aria-hidden="true">
				<i />
				<i />
				<i />
			</span>
			<span className={europaTyping ? "gx-ch-typing-label" : undefined}>
				{names(typing)} {typing.length === 1 ? "is" : "are"} typing{europaTyping ? "…" : ""}
			</span>
		</output>
	);

	const replyBanner = replyTo && (
		<div className="gx-ch-replying">
			<Icon icon="undo" size={12} />
			<span>
				Replying to <b>{nameOf(replyTo.author)}</b>
			</span>
			<span className="gx-ch-replying-text">{plain(replyTo.text).slice(0, 120)}</span>
			<Button variant="minimal" small icon="cross" aria-label="Cancel reply" onClick={(event) => {
				if (document.activeElement === event.currentTarget) event.currentTarget.closest(".gx-ch-composer")?.querySelector("textarea")?.focus({ preventScroll: true });
				setReplyTo(undefined);
			}} />
		</div>
	);

	const messageLoadState = messageLoadError ? (
		<Callout compact intent="danger" role="alert" title="Could not load messages" className="gx-pad">
			<Button ref={messageRetryButton} variant="minimal" text="Try again" onClick={() => {
				messageRetryFocus.current = document.activeElement === messageRetryButton.current;
				setMessageLoadError(false);
				loadMessages();
			}} />
		</Callout>
	) : !loaded ? <Spinner size={20} className="gx-pad gx-ch-spinner" role="status" aria-label="Loading messages" /> : undefined;

	let previousDay = "";

	return (
		<div className={`gx-ch${multiView ? " gx-ch-multiview" : ""}${europa && !multiView ? " gx-ch-europa" : ""}`}>
			<div className="gx-ch-menubar">
				<Popover
					{...menuPortal("gx-ch-edit-menu-portal", !dialog && !adding)}
					onOpened={focusFirstItem}
					onClosed={() => {
						const kind = addingFocus.current;
						addingFocus.current = undefined;
						if (!kind) return;
						document.querySelector<HTMLElement>(kind === "dm" ? ".gx-ch-new input[placeholder='Message a person']" : ".gx-ch-new input[placeholder='Channel name']")?.focus();
					}}
					minimal
					placement="bottom-start"
					content={
						<Menu onKeyDownCapture={stopComposingKeys} onKeyDown={moveMenuFocus}>
							<MenuItem icon="plus" text="New channel" onClick={() => startAdding("channel")} />
							<MenuItem icon="new-person" text="New direct message" onClick={() => startAdding("dm")} />
							{channel && <MenuItem icon="edit" text="Rename channel" disabled={channel.kind === "dm"} onClick={() => setDialog({ mode: "rename", channel, value: String(channel.name ?? "") })} />}
							{channel && <MenuItem icon={channel.archived ? "unarchive" : "archive"} text={channel.archived ? "Unarchive channel" : "Archive channel"} onClick={() => archiveChannel(channel, !channel.archived)} />}
						</Menu>
					}
				>
					<Button variant="minimal" className="gx-plain">Edit</Button>
				</Popover>
				<Popover
					{...menuPortal("gx-ch-view-menu-portal")}
					onOpened={focusFirstItem}
					minimal
					placement="bottom-start"
					content={
						<Menu onKeyDownCapture={stopComposingKeys} onKeyDown={moveMenuFocus}>
							<MenuItem icon="panel-table" text="Multi-view" active={multiView} onClick={() => {
								if (!multiView) {
									setDragging(undefined);
									setMultiChannels([active, ...channels.filter((c) => c.id !== active && !c.archived).map((c) => c.id)].filter(Boolean).slice(0, 3));
								}
								setMultiView(!multiView);
							}} />
							<MenuItem icon={collapsed ? "menu-open" : "menu-closed"} text={collapsed ? "Show sidebar" : "Hide sidebar"} onClick={() => setCollapsed(!collapsed)} />
							<MenuItem icon="document" text="Shared files" active={panel === "files"} onClick={() => setPanel(panel === "files" ? undefined : "files")} />
							<MenuItem icon="info-sign" text="Channel details" active={panel === "info"} onClick={() => setPanel(panel === "info" ? undefined : "info")} />
						</Menu>
					}
				>
					<Button ref={viewTrigger} variant="minimal" className="gx-plain">View</Button>
				</Popover>
				<Popover
					{...menuPortal("gx-ch-window-menu-portal")}
					onOpened={focusFirstItem}
					minimal
					placement="bottom-start"
					content={
						<Menu onKeyDownCapture={stopComposingKeys} onKeyDown={moveMenuFocus}>
							<MenuItem icon="link" text="Copy link" onClick={() => navigator.clipboard?.writeText(location.href)} />
							<MenuItem icon="share" text="Open in new tab" onClick={() => window.open(location.href, "_blank")} />
						</Menu>
					}
				>
					<Button variant="minimal" className="gx-plain">Window</Button>
				</Popover>
			</div>
			{muteFailure && (
				<Callout compact intent="danger" role="alert">
					Could not update channel notifications.{" "}
					<Button variant="minimal" className="gx-plain gx-ch-textbtn" onClick={(event) => {
						handoffActionFailureFocus(event);
						toggleMute(muteFailure);
					}}>Try again</Button>
					<Button variant="minimal" small icon="cross" aria-label="Dismiss notification error" onClick={(event) => dismissActionFailure(event, () => setMuteFailure(undefined))} />
				</Callout>
			)}
			{leaveChannelFailure && (
				<Callout compact intent="danger" role="alert">
					Could not leave {titleOfChannel(leaveChannelFailure)}.{" "}
					<Button variant="minimal" className="gx-plain gx-ch-textbtn" onClick={(event) => {
						handoffActionFailureFocus(event);
						leaveChannel(leaveChannelFailure);
					}}>Try again</Button>
					<Button variant="minimal" small icon="cross" aria-label="Dismiss leave error" onClick={(event) => dismissActionFailure(event, () => setLeaveChannelFailure(undefined))} />
				</Callout>
			)}
			{deleteChannelFailure && (
				<Callout compact intent="danger" role="alert">
					Could not delete {titleOfChannel(deleteChannelFailure)}.{" "}
					<Button variant="minimal" className="gx-plain gx-ch-textbtn" onClick={(event) => {
						handoffActionFailureFocus(event);
						removeChannel(deleteChannelFailure);
					}}>Try again</Button>
					<Button variant="minimal" small icon="cross" aria-label="Dismiss channel delete error" onClick={(event) => dismissActionFailure(event, () => setDeleteChannelFailure(undefined))} />
				</Callout>
			)}
			{reactionFailure && (
				<Callout compact intent="danger" role="alert">
					Could not update reaction.{" "}
					<Button variant="minimal" className="gx-plain gx-ch-textbtn" onClick={(event) => {
						handoffActionFailureFocus(event);
						toggleReaction(reactionFailure.message, reactionFailure.emoji);
					}}>Try again</Button>
					<Button variant="minimal" small icon="cross" aria-label="Dismiss reaction error" onClick={(event) => dismissActionFailure(event, () => setReactionFailure(undefined))} />
				</Callout>
			)}
			{visibilityFailure && (
				<Callout compact intent="danger" role="alert">
					Could not make {titleOfChannel(visibilityFailure)} {visibilityFailure.private ? "public" : "private"}.{" "}
					<Button variant="minimal" className="gx-plain gx-ch-textbtn" onClick={(event) => {
						handoffActionFailureFocus(event);
						toggleVisibility(visibilityFailure);
					}}>Try again</Button>
					<Button variant="minimal" small icon="cross" aria-label="Dismiss visibility error" onClick={(event) => dismissActionFailure(event, () => setVisibilityFailure(undefined))} />
				</Callout>
			)}
			{archiveFailure && (
				<Callout compact intent="danger" role="alert">
					Could not {archiveFailure.archived ? "archive" : "unarchive"} {titleOfChannel(archiveFailure.channel)}.{" "}
					<Button variant="minimal" className="gx-plain gx-ch-textbtn" onClick={(event) => {
						handoffActionFailureFocus(event);
						archiveChannel(archiveFailure.channel, archiveFailure.archived);
					}}>Try again</Button>
					<Button variant="minimal" small icon="cross" aria-label="Dismiss archive error" onClick={(event) => dismissActionFailure(event, () => setArchiveFailure(undefined))} />
				</Callout>
			)}
			<div className="gx-ch-main">
				{!collapsed && (
					<aside className="gx-ch-side">
						{!multiView && <div className="gx-ch-side-head">
							<span>Chat</span>
							<Tip label="Collapse sidebar" buttonRef={collapseTrigger} variant="minimal" small icon="chevron-left" onClick={() => {
								sidebarFocus.current = true;
								setCollapsed(true);
							}} />
						</div>}
						{multiView && (
							<div className="gx-ch-chat-search">
								<InputGroup inputRef={chatSearchInput} small leftIcon="search" placeholder="Search Chat" aria-label="Search Chat" value={chatQuery} onValueChange={(value) => {
									setChatQuery(value);
									setChatSearchAttempt(0);
								}} className="gx-ch-search" onKeyDown={(e) => {
									if (e.key === "ArrowDown" && !composing(e)) {
										const first = document.querySelector<HTMLElement>(".gx-ch-side .gx-ch-hit");
										if (first) {
											e.preventDefault();
											first.focus();
										}
										return;
									}
									if (e.key === "Enter" && !composing(e) && chatHits && typeof chatHits === "object") {
										const hit = chatHits.messages[0];
										const room = chatHits.channels[0];
										if (hit || room) {
											e.preventDefault();
											openHit(hit ? hit.channel : room.id, hit?.id);
										}
										return;
									}
									if (e.key !== "Escape" || !chatQuery || composing(e)) return;
									e.preventDefault();
									setChatQuery("");
								}} />
							</div>
						)}
						<div className={multiView ? "gx-ch-multi-search" : undefined}>
							<InputGroup small leftIcon="search" placeholder={multiView ? "Search joined channels..." : "Search..."} aria-label="Search channels" value={sideFilter} onValueChange={setSideFilter} className="gx-ch-search" onKeyDown={(e) => {
								if (e.key !== "Escape" || !sideFilter || composing(e)) return;
								e.preventDefault();
								setSideFilter("");
							}} />
							{multiView && <Button variant="minimal" icon="plus" aria-label="New channel" onClick={() => startAdding("channel")} />}
						</div>
						{multiView && (
							<Button variant="minimal" className="gx-plain gx-ch-multi-nav" aria-current="location" onClick={() => setChatQuery("")}>
								<Icon icon="grid-view" size={14} aria-hidden="true" />
								Multi-view
							</Button>
						)}
						{favoriteError && <Callout className="gx-ch-new" compact intent="danger" role="alert">Could not update favorites. <Button variant="minimal" className="gx-plain gx-ch-textbtn" aria-label="Try again" onClick={(event) => {
							handoffActionFailureFocus(event);
							toggleFavorite(favoriteError);
						}}>Try again.</Button></Callout>}
						<div className="gx-ch-side-list">
							{multiView && chatQuery.trim() ? <section aria-label="Chat search results">{chatResults()}</section> : <>
							{needle && available.length === 0 && archived.length === 0 && <output className="gx-ch-side-empty">No channels match "{sideFilter.trim()}"</output>}
							{favorites.length > 0 && section("favorites", "Favorites", undefined, favorites)}
							{section("channels", "Channels", "channel", shownRooms)}
							{open.channels && !needle && rooms.length > 5 && (
								<Button variant="minimal" className="gx-plain gx-ch-more" onClick={() => setMore(!more)}>
									<Icon icon={more ? "caret-up" : "caret-down"} size={12} />
									{more ? "Show less" : `Show ${rooms.length - 5} more`}
								</Button>
							)}
							{section("dms", europa && !multiView ? "Direct Messages" : "Direct messages", "dm", dms)}
							{archived.length > 0 && section("archived", "Archived", undefined, archived)}
							</>}
						</div>
					</aside>
				)}
				{multiView ? (
					<section className="gx-ch-multi" aria-label="Multi-view">
						<header className="gx-ch-multi-toolbar">
							<Button variant="minimal" className="gx-ch-multi-toggle" icon={collapsed ? "menu-open" : "menu-closed"} aria-expanded={!collapsed} aria-label={collapsed ? "Expand sidebar" : "Hide channel sidebar"} onClick={() => setCollapsed(!collapsed)} />
							<div className="gx-ch-multi-heading">
								<strong><Icon icon="grid-view" size={16} aria-hidden="true" />Multi-view</strong>
								<span>Displaying {multiChannels.length} channel{multiChannels.length === 1 ? "" : "s"}</span>
							</div>
							<Button ref={multiExit} variant="minimal" small text="Exit multi-view" onClick={(event) => {
								restoreViewFocus.current = document.activeElement === event.currentTarget;
								setMultiView(false);
							}} />
						</header>
						{messageLoadState}
						<div className="gx-ch-multi-columns">
							{multiChannels.map((id) => channels.find((c) => c.id === id)).filter((c): c is Saved => Boolean(c)).map((room) => (
								<section className="gx-ch-multi-room" key={room.id} aria-label={titleOfChannel(room)}>
									<header className="gx-ch-multi-room-head">
										<Icon icon={room.private ? "lock" : "globe"} size={12} />
										<strong>{titleOfChannel(room)}</strong>
										<Tip label={`Remove ${titleOfChannel(room)} from multi-view`} variant="minimal" small icon="cross" data-multi-remove={room.id} onClick={() => dropMultiRoom(room.id)} />
									</header>
									<div className="gx-ch-multi-stream">
										{all.filter((m) => m.channel === room.id && !m.parentId && !m.system).map((m, index, messages) => (
											<Fragment key={m.id}>
												{(index === 0 || dayOf(m.createdAt) !== dayOf(messages[index - 1].createdAt)) && <div className="gx-ch-day"><span>{dayLabel(m.createdAt)}</span></div>}
												<article className="gx-ch-multi-message">
													<PersonAvatar person={find(m.author)} fallback={m.author} size={18} />
													<div>
														<b>{nameOf(m.author)}</b><time>{timeOf(m.createdAt)}</time>
														<div className="gx-ch-text"><RichText text={m.text} mentions={m.mentions ?? []} renderMention={renderMention} /></div>
														{(m.files ?? []).map((f) => <a className="gx-ch-download" key={f.id ?? f.name} href={fileUrl(f)} download={f.name}>{isImage(f) ? <img className="gx-ch-multi-image" src={fileUrl(f)} alt={f.name} /> : <span className="gx-ch-download-label">Download {f.name} ({sizeOf(f.size)})</span>}</a>)}
														{cards(m)}
														{urlsIn(m.text).map((url) => (
															<LinkEmbed key={url} url={url} />
														))}
													</div>
												</article>
											</Fragment>
										))}
									</div>
									{!room.archived && <Composer channel={room.id} draftKey={room.id} placeholder={`Message ${titleOfChannel(room)}`} onSend={async (out) => {
										upsert(await saved.create("messages", { channel: room.id, ...out }) as Message);
										markSeen(room.id);
									}} />}
								</section>
							))}
							{multiChannels.length === 0 && <NonIdealState icon="chat" title="Choose channels" description="Select channels in the sidebar to display them here." />}
						</div>
					</section>
				) : channel ? (
					<section
						className={`gx-ch-room${dragging ? " gx-dragging" : ""}`}
						aria-label="Messages"
						onDragOver={(e) => {
							if (channel.archived || !e.dataTransfer.types.some((type) => type === "Files" || type === "text/uri-list")) return;
							e.preventDefault();
							setDragging(e.dataTransfer.types.includes("Files") ? "file" : "artifact");
						}}
						onDragLeave={(e) => {
							if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(undefined);
						}}
						onDrop={(e) => {
							const transfer = e.dataTransfer;
							if (!transfer.files.length && !transfer.types.includes("text/uri-list")) return;
							e.preventDefault();
							setDragging(undefined);
							if (channel.archived) return;
							if (transfer.files.length) return dropTarget.current?.([...transfer.files]);
							const url = sharedChatLink(transfer.getData("text/uri-list"), location.origin);
							if (url && !sharing) setSharing({ url, channel: channel.id });
						}}
					>
						<header className={`gx-ch-head${filter !== undefined ? " gx-ch-head-searching" : ""}`}>
							{collapsed && <Tip label="Expand sidebar" buttonRef={expandTrigger} variant="minimal" small icon="chevron-right" onClick={() => {
								sidebarFocus.current = true;
								setCollapsed(false);
							}} />}
							<div className="gx-ch-head-text">
								<span className="gx-ch-title">
									{channel.kind === "dm" ? <PersonAvatar person={find(dmPeer(channel))} fallback={titleOfChannel(channel)} size={16} /> : <Icon icon={channel.private ? "lock" : "globe"} size={12} />}
									<span className="gx-ch-title-label" title={titleOfChannel(channel)}>{titleOfChannel(channel)}</span>
									{Boolean(channel.archived) && <Tag minimal>Archived</Tag>}
								</span>
								<span className="gx-ch-muted gx-ch-head-sub">
									{members.length} member{members.length === 1 ? "" : "s"}
									{channel.topic ? ` • ${String(channel.topic)}` : ` • ${titleOfChannel(channel)}`}
								</span>
							</div>
							<span className="gx-ch-spacer" />
							{filter !== undefined && (
								<InputGroup small autoFocus leftIcon="search" placeholder="Search messages" aria-label="Search messages" value={filter} onValueChange={setFilter} className="gx-ch-filter" onKeyDown={(e) => {
									if (e.key !== "Escape" || composing(e)) return;
									e.preventDefault();
									setFilter(undefined);
									messageSearchTrigger.current?.focus();
								}} />
							)}
							<Tip label="Search messages" buttonRef={messageSearchTrigger} variant="minimal" icon="search" aria-pressed={filter !== undefined} active={filter !== undefined} onClick={() => setFilter(filter === undefined ? "" : undefined)} />
							<Popover
								{...menuPortal("gx-ch-pins-portal")}
								onOpening={pinned.length ? undefined : focusPinnedMessages}
								onOpened={focusPinnedMessages}
								minimal
								placement="bottom-end"
								modifiers={{ flip: { options: { fallbackPlacements: ["top-end", "bottom-end"] } }, preventOverflow: { options: { altAxis: true, tether: false, padding: 4 } } }}
								content={
									<div className="gx-ch-pins" tabIndex={-1}>
										<div className="gx-ch-pins-head">Pinned messages</div>
										{pinned.length === 0 && (messageLoadError ? (
											<span className="gx-ch-muted gx-ch-empty">Could not load pinned messages.</span>
										) : !loaded ? (
											<output className="gx-ch-muted gx-ch-empty" aria-label="Loading pinned messages">Loading pinned messages…</output>
										) : (
											<span className="gx-ch-muted gx-ch-empty">Nothing is pinned in this channel.</span>
										))}
										{pinned.map((m) => (
											<Button variant="minimal" key={m.id} className="gx-plain gx-ch-pin bp6-popover-dismiss" onClick={() => jumpTo(m)}>
												<PersonAvatar person={find(m.author)} fallback={m.author} size={18} />
												<span className="gx-ch-pin-body">
													<span>
														<b>{nameOf(m.author)}</b> <span className="gx-ch-muted">{dayLabel(m.createdAt)}, {timeOf(m.createdAt)}</span>
													</span>
													<span className="gx-ch-pin-text">{plain(m.text) || "Attachment"}</span>
												</span>
											</Button>
										))}
									</div>
								}
							>
								<Tip label="Pinned messages" buttonRef={pinsTrigger} variant="minimal" icon="pin" text={pinned.length || undefined} />
							</Popover>
							<Tip label="Members" buttonRef={infoTrigger} variant="minimal" icon="user" active={panel === "info"} onClick={() => setPanel(panel === "info" ? undefined : "info")} />
							<Tip label="Shared files" buttonRef={filesTrigger} variant="minimal" icon="folder-close" active={panel === "files"} onClick={() => setPanel(panel === "files" ? undefined : "files")} />
							<Popover minimal placement="bottom-end" modifiers={{ flip: { options: { fallbackPlacements: ["top-end", "bottom-end"] } }, preventOverflow: { options: { altAxis: true, tether: false, padding: 4 } } }} onOpened={focusFirstItem} content={channelMenu(channel)} {...menuPortal("gx-ch-channel-menu-portal")}>
								<Tip label="Channel actions" buttonRef={channelActionsTrigger} variant="minimal" icon="more" />
							</Popover>
						</header>
						{pinError?.channel === channel.id && byId(pinError.id) && (
							<Callout intent="danger" role="alert" compact>
								Could not {pinError.pinned ? "unpin" : "pin"} this message. <Button variant="minimal" className="gx-plain gx-ch-textbtn" text="Try again" onClick={(event) => {
									if (document.activeElement === event.currentTarget) pinsTrigger.current?.focus({ preventScroll: true });
									togglePin(pinError);
								}} /> <Button variant="minimal" className="gx-plain gx-ch-textbtn" text="Dismiss" onClick={(event) => {
									if (document.activeElement === event.currentTarget) pinsTrigger.current?.focus({ preventScroll: true });
									setPinError(undefined);
								}} />
							</Callout>
						)}
						<div className="gx-ch-stream" ref={stream} onScroll={(e) => {
							const box = e.currentTarget;
							setAtBottom(box.scrollHeight - box.scrollTop - box.clientHeight < 80);
						}}>
							{messageLoadState}
							<div className="gx-ch-intro">
								<h2>{titleOfChannel(channel)}</h2>
								<p className="gx-ch-muted">
									{channel.createdBy && `${channel.createdBy === me ? "You" : nameOf(channel.createdBy)} created this room. `}This is the start of <b>{titleOfChannel(channel)}</b>.
									<br />
									Topic: {String(channel.topic || "none")}{" "}
									<Button variant="minimal" className="gx-plain gx-ch-textbtn" onClick={() => setDialog({ mode: "topic", channel, value: String(channel.topic ?? "") })}>
										(edit)
									</Button>
								</p>
								<Button variant="minimal" className="gx-plain gx-ch-textbtn gx-ch-members" onClick={() => setEditing(members.map((m) => find(m)?.id ?? m))}>
									<Icon icon="people" size={14} />
									Edit members
								</Button>
							</div>
							{loaded && shown.length === 0 && filter && <NonIdealState icon="search" title="No matching messages" />}
							{shown.map((m, i) => {
								const day = dayOf(m.createdAt);
								const separator = day !== previousDay;
								previousDay = day;
								const before = shown[i - 1];
								const grouped = Boolean(before && !separator && !before.system && !m.system && !m.replyTo && before.author === m.author && m.id !== firstUnread && new Date(m.createdAt).getTime() - new Date(before.createdAt).getTime() < 7 * 60000);
								return (
									<Fragment key={m.id}>
										{separator && (
											<div className="gx-ch-day">
												<span>{dayLabel(m.createdAt)}</span>
											</div>
										)}
										{m.id === firstUnread && (
											<div className="gx-ch-new-line">
												<span>New</span>
											</div>
										)}
										{m.system ? (
											<div className="gx-ch-system" id={`gx-msg-${m.id}`}>
												<PersonAvatar person={find(m.author)} fallback={m.author} size={14} />
												<span>{m.system === "invited" ? <><b>{nameOf(m.author)}</b> invited <b>{nameOf(m.subject ?? "")}</b></> : <><b>{nameOf(m.author)}</b> {m.system === "left" ? "left" : "joined"} the channel.</>}</span>
											</div>
										) : renderMessage(m, false, grouped)}
									</Fragment>
								);
							})}
						</div>
						{!atBottom && (
							<Button
								className="gx-ch-jump"
								small
								icon="arrow-down"
								text="Jump to latest"
								onClick={() => {
									stream.current?.scrollTo({ top: stream.current.scrollHeight, behavior: jumpScrollBehavior() });
									markSeen(active);
									document.querySelector<HTMLTextAreaElement>(".gx-ch-composer textarea")?.focus({ preventScroll: true });
								}}
							/>
						)}
						{dragging && (
							<div className={`gx-ch-drop${dragging === "artifact" ? " gx-ch-artifact-drop" : ""}`}>
								<Icon icon={dragging === "artifact" ? "circle-arrow-down" : "cloud-upload"} size={dragging === "artifact" ? 16 : 28} />
								{dragging === "artifact" ? "DROP HERE" : "Drop files to attach"}
							</div>
						)}
						{europaTyping && typingLine}
						{channel.archived ? (
							<footer className="gx-ch-composer">
								<Callout compact icon="archive" className="gx-ch-archived">
									This channel is archived.{" "}
									<Button variant="minimal" className="gx-plain gx-ch-textbtn" onClick={(event) => {
										const button = event.currentTarget;
										const room = event.detail === 0 && document.activeElement === button ? button.closest<HTMLElement>(".gx-ch-room") : null;
										archiveChannel(channel, false, room ?? undefined);
									}}>
										Unarchive
									</Button>
								</Callout>
							</footer>
						) : (
							<Composer
								key={channel.id}
								channel={channel.id}
								draftKey={channel.id}
								placeholder={`Message ${channel.kind === "dm" ? titleOfChannel(channel) : `#${titleOfChannel(channel)}`}`}
								dropTarget={dropTarget}
								focusKey={replyTo?.id}
								above={replyBanner}
								onEscape={() => setReplyTo(undefined)}
								onEditLast={() => {
									const last = [...top].reverse().find((m) => !m.system && m.author === me);
									if (last) startEdit(last);
								}}
								onSend={async (out) => {
									const quoted = replyTo?.id;
									await send(out, quoted ? { replyTo: quoted } : {});
									setReplyTo((current) => (current === replyTo ? undefined : current));
								}}
							/>
						)}
						{!europaTyping && typingLine}
					</section>
				) : (
					<NonIdealState icon="chat" title="No channels" action={<Button icon="plus" text="New channel" onClick={() => startAdding("channel")} />} />
				)}
				{!multiView && channel && panel && (
					<aside
						className={`gx-ch-panel${panel === "thread" ? " gx-ch-thread" : ""}`}
						onDragOver={(e) => {
							if (acceptsThreadFiles && e.dataTransfer.types.includes("Files")) e.preventDefault();
						}}
						onDrop={(e) => {
							if (!acceptsThreadFiles || !e.dataTransfer.files.length) return;
							e.preventDefault();
							threadDrop.current?.([...e.dataTransfer.files]);
						}}
					>
						<header className="gx-ch-panel-head">
							<div>
								<span className={panel === "files" ? "gx-ch-panel-title gx-ch-files-title" : "gx-ch-panel-title"}>{panel === "files" ? "Shared Files" : panel === "thread" ? "Thread" : "Details"}</span>
								<span className="gx-ch-muted" title={titleOfChannel(channel)}>{titleOfChannel(channel)}</span>
							</div>
							<Tip label="Close panel" variant="minimal" small icon="cross" onClick={(event) => {
								if (panel === "info") infoTrigger.current?.focus();
								if (panel === "files") filesTrigger.current?.focus();
								if (panel === "thread" && document.activeElement === event.currentTarget) document.querySelector<HTMLTextAreaElement>('.gx-ch-room textarea[aria-label="Message"]')?.focus({ preventScroll: true });
								setPanel(undefined);
							}} />
						</header>
						{panel === "thread" &&
							(thread && thread.channel === active ? (
								<>
									<div className="gx-ch-panel-list gx-ch-thread-list">
										{renderMessage(thread, true)}
										<div className="gx-ch-thread-count">
											<span>
												{repliesOf(thread.id).length} {repliesOf(thread.id).length === 1 ? "reply" : "replies"}
											</span>
										</div>
										{repliesOf(thread.id).map((r) => (
											<div key={r.id} id={`gx-msg-${r.id}`}>
												{renderMessage(r, true)}
											</div>
										))}
									</div>
									{!channel.archived && (
										<Composer
											key={`thread:${thread.id}`}
											channel={channel.id}
											draftKey={`thread:${thread.id}`}
											placeholder="Reply in thread..."
											dropTarget={threadDrop}
											focusKey={thread.id}
											onEscape={() => {
												setPanel(undefined);
												document.querySelector<HTMLTextAreaElement>('.gx-ch-room textarea[aria-label="Message"]')?.focus({ preventScroll: true });
											}}
											onEditLast={() => {
												const last = repliesOf(thread.id).reverse().find((m) => !m.system && m.author === me);
												if (last) startEdit(last, true);
											}}
											onSend={(out) => send(out, { parentId: thread.id })}
										/>
									)}
								</>
							) : (
								<span className="gx-ch-muted gx-ch-empty">This thread is no longer available.</span>
							))}
						{panel === "files" && (
							<div className="gx-ch-panel-list gx-ch-files-list">
								{messages.flatMap(cards)}
								{loaded && !messageLoadError && shared.length === 0 && !messages.some((m) => m.mentions?.some((hit) => hit.type !== "user")) && <span className="gx-ch-muted gx-ch-empty">No files shared yet.</span>}
								{shared.map((f) => (
									<div key={f.key} className="gx-ch-file">
										<Icon icon="paperclip" size={16} className="gx-ch-clip" />
										<div className="gx-ch-card-body">
											<a className="gx-ch-link" href={fileUrl(f)} download={f.name}>
												{f.name}
											</a>
											<span className="gx-ch-muted">Uploaded by {nameOf(f.by)}</span>
										</div>
										{isImage(f) && <img className="gx-ch-file-thumb" src={fileUrl(f)} alt="" />}
									</div>
								))}
							</div>
						)}
						{panel === "info" && (
							<div className="gx-ch-panel-list">
								<span className="gx-ch-muted">Topic</span>
								<span>{String(channel.topic || "none")}</span>
								<span className="gx-ch-muted">Members</span>
								{members.map((key) => (
									<span key={key} className="gx-ch-member">
										<PersonAvatar person={find(key)} fallback={key} size={18} />
										{nameOf(key)}
										{online.includes(find(key)?.id ?? key) && <span className="gx-ch-presence gx-online" role="img" aria-label="Online" />}
									</span>
								))}
								{channel.kind !== "dm" && (
									<Button small icon="people" text="Manage members" className="gx-ch-manage" onClick={() => setEditing(members.map((m) => find(m)?.id ?? m))} />
								)}
							</div>
						)}
					</aside>
				)}
			</div>
			{sharing && <ShareArtifact key={sharing.url} url={sharing.url} onClose={() => setSharing(undefined)} onShare={async (text) => {
				const created = await saved.create("messages", { channel: sharing.channel, text, mentions: [], files: [] }) as Message;
				upsert(created);
			}} />}
			<Dialog isOpen={Boolean(editing)} onClose={closeMembers} onClosed={returnDialogFocus} onOpened={placeDialogFocus(".bp6-tag-input input")} title="Manage members" icon="people" className="bp6-dark gx-ch-dialog">
				<DialogBody onKeyDownCapture={stopComposingKeys}>
					{membersError && <Callout intent="danger" role="alert">{membersError}</Callout>}
					<UsersInput popoverProps={directoryPopover} value={editing ?? []} onChange={(ids) => {
						if (membersSaving) return;
						setMembersError("");
						setEditing(ids);
					}} />
				</DialogBody>
				<DialogFooter
					actions={
						<>
							<Button text="Cancel" onClick={closeMembers} />
							<Button
								intent="primary"
								text="Save members"
								icon={membersSaving ? <Spinner size={16} /> : undefined}
								disabled={!editing?.length}
								aria-disabled={membersSaving || undefined}
								aria-busy={membersSaving || undefined}
								onClick={async () => {
									if (!channel || !editing?.length || membersPending.current) return;
									membersPending.current = true;
									const request = ++membersRequest.current;
									setMembersSaving(true);
									setMembersError("");
									try {
										await updateChannel(channel, { members: editing });
										if (membersRequest.current !== request) return;
										setEditing(undefined);
										if (channel.private && channel.createdBy !== me && !editing.includes(me)) {
											setPanel(undefined);
											setChannels((list) => (list ?? []).filter((x) => x.id !== channel.id));
											return;
										}
										setPanel("info");
									} catch {
										if (membersRequest.current !== request) return;
										setMembersError("Could not save members. Try again.");
									} finally {
										membersPending.current = false;
										if (membersRequest.current === request) setMembersSaving(false);
									}
								}}
							/>
						</>
					}
				/>
			</Dialog>
			<Dialog isOpen={Boolean(dialog)} onOpened={() => dialogInput.current?.focus()} onClose={() => {
				dialogPending.current = false;
				setDialog(undefined);
			}} onClosed={returnDialogFocus} title={dialog?.mode === "rename" ? "Rename channel" : "Edit topic"} icon={dialog?.mode === "rename" ? "edit" : "annotation"} className="bp6-dark gx-ch-dialog">
				<form
					onKeyDownCapture={stopComposingKeys}
					onSubmit={async (e) => {
						e.preventDefault();
						if (!dialog || dialog.saving || dialogPending.current) return;
						const value = dialog.value.trim();
						if (dialog.mode === "rename" && !value) return;
						dialogPending.current = true;
						const pending = { ...dialog, saving: true, error: undefined };
						setDialog(pending);
						try {
							await updateChannel(dialog.channel, dialog.mode === "rename" ? { name: value } : { topic: value });
							setDialog((current) => current === pending ? undefined : current);
						} catch {
							setDialog((current) => current === pending ? { ...pending, saving: false, error: "Could not save changes. Try again." } : current);
							requestAnimationFrame(() => dialogInput.current?.focus());
						} finally {
							dialogPending.current = false;
						}
					}}
				>
					<DialogBody>
						{dialog?.error && <Callout intent="danger" role="alert">{dialog.error}</Callout>}
						<InputGroup inputRef={dialogInput} autoFocus readOnly={dialog?.saving} aria-busy={dialog?.saving || undefined} aria-label={dialog?.mode === "rename" ? "Channel name" : "Topic"} placeholder={dialog?.mode === "rename" ? "Channel name" : "What is this channel about?"} value={dialog?.value ?? ""} onValueChange={(value) => dialog && setDialog({ ...dialog, value, error: undefined })} />
					</DialogBody>
					<DialogFooter
						actions={
							<>
								<Button text="Cancel" onClick={() => {
									dialogPending.current = false;
									setDialog(undefined);
								}} />
								<Button intent="primary" type="submit" text="Save" icon={dialog?.saving ? <Spinner size={16} /> : undefined} aria-disabled={dialog?.saving || undefined} aria-busy={dialog?.saving || undefined} disabled={dialog?.mode === "rename" && !dialog.value.trim()} />
							</>
						}
					/>
				</form>
			</Dialog>
			<Alert className="bp6-dark gx-ch-dialog" isOpen={Boolean(confirm)} canEscapeKeyCancel={!deleting} onOpening={focusAlertCancel} onOpened={focusAlertCancel} loading={deleting} intent="danger" icon="trash" confirmButtonText="Delete" cancelButtonText="Cancel" onClosed={focusAfterDelete} onCancel={() => {
				setDeleteError("");
				setConfirm(undefined);
			}} onConfirm={() => confirm && remove(confirm)}>
				{deleteError && <Callout intent="danger" role="alert">{deleteError}</Callout>}
				<p>Delete this message{confirm && confirm.author !== me ? ` from ${nameOf(confirm.author)}` : ""}? {confirm && repliesOf(confirm.id).length ? "Its thread replies are deleted too. " : ""}This can't be undone.</p>
			</Alert>
			<Alert className="bp6-dark gx-ch-dialog" isOpen={Boolean(confirmChannel)} canEscapeKeyCancel={!deletingChannelRoom} onOpening={focusAlertCancel} onOpened={focusAlertCancel} loading={deletingChannelRoom} intent="danger" icon="trash" confirmButtonText="Delete channel" cancelButtonText="Cancel" onClosed={focusAfterDelete} onCancel={() => !deletingChannelRoom && setConfirmChannel(undefined)} onConfirm={() => confirmChannel && removeChannel(confirmChannel)}>
				<p>Delete {confirmChannel ? titleOfChannel(confirmChannel) : "this channel"} for everyone? Its messages and files are deleted too. This can't be undone.</p>
			</Alert>
		</div>
	);
};
