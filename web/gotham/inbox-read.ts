export const inboxRead = (at: string, seenAt: string | undefined, state?: Record<string, unknown>) => Boolean(state?.read || (seenAt && at <= seenAt && seenAt !== state?.unreadAtChatCursor));

export const unreadCursor = (read: boolean | undefined, seenAt?: string) => read === false && seenAt ? { unreadAtChatCursor: seenAt } : {};

export const archiveChange = (archived: boolean) => archived ? { archived: false } : { archived: true, read: true };
