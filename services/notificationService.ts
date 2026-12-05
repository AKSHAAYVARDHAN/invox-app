import {
    collection,
    doc,
    getDocs,
    onSnapshot,
    query,
    serverTimestamp,
    updateDoc,
    where,
    orderBy,
    limit,
    deleteDoc,
    writeBatch,
    setDoc,
    startAfter,
    QueryDocumentSnapshot,
    DocumentData,
    DocumentReference,
} from 'firebase/firestore';
import { db } from '../firebase';
import { COLLECTIONS, sanitizeForFirestore } from './firestoreService';
import type { InvoxNotification, NotificationType } from '../types';

export interface CreateNotificationInput {
    id?: string;
    recipientId: string;
    actorId?: string;
    actorName?: string;
    actorAvatar?: string | null;
    actorUsername?: string;
    type: NotificationType | string;
    title: string;
    body: string;
    targetType?: 'message' | 'team' | 'collab' | 'profile' | 'application' | 'post' | 'url';
    targetId?: string;
    metadata?: Record<string, any>;
}

export interface SubscribeNotificationsOptions {
    filter?: 'all' | 'unread';
    limitCount?: number;
}

export type NotificationEventMatchCriteria =
    | {
          kind: 'conversation_messages';
          conversationId: string;
          seenMessageIds?: ReadonlySet<string> | string[];
          allMessagesSeen?: boolean;
      }
    | {
          kind: 'team_messages';
          teamId: string;
          seenMessageIds?: ReadonlySet<string> | string[];
          allMessagesSeen?: boolean;
      }
    | {
          kind: 'team_activity';
          teamId: string;
          types: string[];
          actorId?: string;
          inviteToken?: string;
      }
    | {
          kind: 'connection';
          actorId: string;
          types: Array<'connection_request' | 'connection_accepted'>;
      }
    | {
          kind: 'collab_application';
          applicationId?: string;
          collabId?: string;
          types: Array<'collab_application' | 'collab_accepted' | 'collab_declined'>;
      };

const FIRESTORE_BATCH_CHUNK_SIZE = 450;

// In-flight deduplication map for event-aware notification syncs
const inFlightEventSyncs = new Map<string, Promise<string[]>>();

// Active view matchers for reconciling late-arriving notifications while an event is visible on screen
const activeNotificationViewMatchers = new Map<string, (notif: InvoxNotification) => boolean>();

/**
 * Registers an active visible view (e.g. an open Comrades/Collab conversation or Crew/Team chat)
 * so late-arriving notifications for already-seen messages reconcile automatically without extra listeners.
 */
export const registerActiveNotificationView = (
    viewKey: string,
    matcher: (notif: InvoxNotification) => boolean,
): (() => void) => {
    if (!viewKey) return () => {};
    activeNotificationViewMatchers.set(viewKey, matcher);
    return () => {
        if (activeNotificationViewMatchers.get(viewKey) === matcher) {
            activeNotificationViewMatchers.delete(viewKey);
        }
    };
};

/**
 * Returns unread notification IDs that match any currently active & visible application view.
 */
export const getMatchingActiveViewNotificationIds = (
    notifications: InvoxNotification[],
): string[] => {
    if (activeNotificationViewMatchers.size === 0 || notifications.length === 0) return [];
    const matchers = Array.from(activeNotificationViewMatchers.values());
    const matchedIds: string[] = [];

    for (const notif of notifications) {
        if (!notif || notif.read) continue;
        if (matchers.some((matcher) => {
            try {
                return matcher(notif);
            } catch {
                return false;
            }
        })) {
            matchedIds.push(notif.id);
        }
    }

    return matchedIds;
};

/**
 * Normalizes a Firestore notification document into an InvoxNotification model.
 */
export const normalizeNotification = (id: string, data: any): InvoxNotification => {
    const rawMeta = data.metadata && typeof data.metadata === 'object' ? data.metadata : {};
    const mergedMeta = {
        ...rawMeta,
        ...(data.conversationId && !rawMeta.conversationId ? { conversationId: data.conversationId } : {}),
        ...(data.messageId && !rawMeta.messageId ? { messageId: data.messageId } : {}),
        ...(data.teamId && !rawMeta.teamId ? { teamId: data.teamId } : {}),
        ...(data.applicationId && !rawMeta.applicationId ? { applicationId: data.applicationId } : {}),
        ...(data.collabId && !rawMeta.collabId ? { collabId: data.collabId } : {}),
        ...(data.roleId && !rawMeta.roleId ? { roleId: data.roleId } : {}),
        ...(data.userId && !rawMeta.userId ? { userId: data.userId } : {}),
        ...(data.requesterId && !rawMeta.requesterId ? { requesterId: data.requesterId } : {}),
        ...(data.inviteToken && !rawMeta.inviteToken ? { inviteToken: data.inviteToken } : {}),
    };

    return {
        id,
        recipientId: data.recipientId || '',
        actorId: data.actorId || data.senderId || undefined,
        senderId: data.senderId || data.actorId || undefined,
        actorName: data.actorName || data.senderName || undefined,
        actorAvatar: data.actorAvatar || data.senderAvatar || null,
        actorUsername: data.actorUsername || undefined,
        type: data.type || 'system',
        title: data.title || 'Notification',
        body: data.body || data.message || '',
        message: data.message || data.body || '',
        read: Boolean(data.read),
        readAt: data.readAt || null,
        createdAt: data.createdAt || new Date(),
        targetType: data.targetType || (mergedMeta.conversationId ? 'message' : mergedMeta.teamId ? 'team' : mergedMeta.collabId ? 'collab' : undefined),
        targetId: data.targetId || mergedMeta.conversationId || mergedMeta.teamId || mergedMeta.collabId || undefined,
        metadata: mergedMeta,
    };
};

function toReadonlySet(values?: ReadonlySet<string> | string[]): ReadonlySet<string> | null {
    if (!values) return null;
    if (values instanceof Set) return values;
    if (Array.isArray(values)) return new Set(values.filter(Boolean));
    return null;
}

/**
 * Pure event-matching predicate determining whether a notification corresponds to
 * a specific viewed/handled application event.
 */
export const doesNotificationMatchEvent = (
    notif: InvoxNotification,
    criteria: NotificationEventMatchCriteria,
): boolean => {
    if (!notif || notif.read) return false;
    const meta = notif.metadata || {};
    const type = String(notif.type || '');
    const targetType = notif.targetType;

    switch (criteria.kind) {
        case 'conversation_messages': {
            if (!criteria.conversationId) return false;
            // Strictly exclude team/crew notifications from direct conversation matches
            if (targetType === 'team' || type === 'message_team') return false;
            const isMessageNotif =
                targetType === 'message' ||
                type === 'message_direct' ||
                type === 'collab_message';
            if (!isMessageNotif) return false;

            const notifConvId = meta.conversationId || notif.targetId;
            if (notifConvId !== criteria.conversationId) return false;

            const seenSet = toReadonlySet(criteria.seenMessageIds);
            const notifMsgId = typeof meta.messageId === 'string' && meta.messageId ? meta.messageId : null;
            const notifMsgIds = Array.isArray(meta.messageIds)
                ? meta.messageIds.filter((id: unknown): id is string => typeof id === 'string' && id.length > 0)
                : null;

            // Multi-message aggregated notification: require all represented messages to be seen
            if (notifMsgIds && notifMsgIds.length > 0) {
                if (seenSet) {
                    return notifMsgIds.every((id) => seenSet.has(id));
                }
                return criteria.allMessagesSeen === true;
            }

            // Single-message notification: require that specific message to be seen
            if (notifMsgId) {
                if (seenSet) {
                    return seenSet.has(notifMsgId);
                }
                return criteria.allMessagesSeen === true;
            }

            // Legacy notification without messageId: synchronize once all loaded incoming messages are seen
            return criteria.allMessagesSeen !== false;
        }

        case 'team_messages': {
            if (!criteria.teamId) return false;
            const isTeamMessageNotif =
                type === 'message_team' ||
                (targetType === 'team' && type === 'message_direct');
            if (!isTeamMessageNotif) return false;

            const notifTeamId = meta.teamId || notif.targetId;
            if (notifTeamId !== criteria.teamId) return false;

            const seenSet = toReadonlySet(criteria.seenMessageIds);
            const notifMsgId = typeof meta.messageId === 'string' && meta.messageId ? meta.messageId : null;
            const notifMsgIds = Array.isArray(meta.messageIds)
                ? meta.messageIds.filter((id: unknown): id is string => typeof id === 'string' && id.length > 0)
                : null;

            if (notifMsgIds && notifMsgIds.length > 0) {
                if (seenSet) {
                    return notifMsgIds.every((id) => seenSet.has(id));
                }
                return criteria.allMessagesSeen === true;
            }

            if (notifMsgId) {
                if (seenSet) {
                    return seenSet.has(notifMsgId);
                }
                return criteria.allMessagesSeen === true;
            }

            return criteria.allMessagesSeen !== false;
        }

        case 'team_activity': {
            if (!criteria.teamId || criteria.types.length === 0) return false;
            if (!criteria.types.includes(type)) return false;

            const notifTeamId = meta.teamId || notif.targetId;
            if (notifTeamId !== criteria.teamId) return false;

            if (criteria.actorId) {
                const notifActor = meta.requesterId || meta.memberId || notif.actorId || notif.senderId;
                if (notifActor !== criteria.actorId) return false;
            }

            if (criteria.inviteToken && meta.inviteToken && meta.inviteToken !== criteria.inviteToken) {
                return false;
            }

            return true;
        }

        case 'connection': {
            if (!criteria.actorId || criteria.types.length === 0) return false;
            if (!criteria.types.includes(type as 'connection_request' | 'connection_accepted')) return false;

            const notifActor = notif.actorId || notif.senderId || meta.userId || notif.targetId;
            return notifActor === criteria.actorId;
        }

        case 'collab_application': {
            if (criteria.types.length === 0) return false;
            if (!criteria.types.includes(type as 'collab_application' | 'collab_accepted' | 'collab_declined')) {
                return false;
            }

            if (criteria.applicationId) {
                return meta.applicationId === criteria.applicationId || notif.targetId === criteria.applicationId;
            }
            if (criteria.collabId) {
                return meta.collabId === criteria.collabId || notif.targetId === criteria.collabId;
            }
            return false;
        }

        default:
            return false;
    }
};

function buildEventSyncKey(userId: string, criteria: NotificationEventMatchCriteria): string {
    switch (criteria.kind) {
        case 'conversation_messages': {
            const seenCount = toReadonlySet(criteria.seenMessageIds)?.size ?? 'any';
            return `${userId}:conv:${criteria.conversationId}:${seenCount}:${criteria.allMessagesSeen ? 'all' : 'partial'}`;
        }
        case 'team_messages': {
            const seenCount = toReadonlySet(criteria.seenMessageIds)?.size ?? 'any';
            return `${userId}:team_msg:${criteria.teamId}:${seenCount}:${criteria.allMessagesSeen ? 'all' : 'partial'}`;
        }
        case 'team_activity':
            return `${userId}:team_act:${criteria.teamId}:${criteria.types.join(',')}:${criteria.actorId || ''}`;
        case 'connection':
            return `${userId}:conn:${criteria.actorId}:${criteria.types.join(',')}`;
        case 'collab_application':
            return `${userId}:collab:${criteria.applicationId || criteria.collabId || ''}:${criteria.types.join(',')}`;
    }
}

async function commitNotificationUpdatesInBatches(
    refs: DocumentReference<DocumentData>[],
    payload: Record<string, any>,
): Promise<void> {
    for (let i = 0; i < refs.length; i += FIRESTORE_BATCH_CHUNK_SIZE) {
        const chunk = refs.slice(i, i + FIRESTORE_BATCH_CHUNK_SIZE);
        const batch = writeBatch(db);
        for (const ref of chunk) {
            batch.update(ref, payload);
        }
        await batch.commit();
    }
}

async function commitNotificationDeletesInBatches(
    refs: DocumentReference<DocumentData>[],
): Promise<void> {
    for (let i = 0; i < refs.length; i += FIRESTORE_BATCH_CHUNK_SIZE) {
        const chunk = refs.slice(i, i + FIRESTORE_BATCH_CHUNK_SIZE);
        const batch = writeBatch(db);
        for (const ref of chunk) {
            batch.delete(ref);
        }
        await batch.commit();
    }
}

/**
 * Atomically marks a specific set of notification IDs belonging to the authenticated user as read.
 */
export const markNotificationIdsAsRead = async (
    userId: string,
    notificationIds: string[],
): Promise<number> => {
    const uniqueIds = Array.from(new Set(notificationIds.filter(Boolean)));
    if (!userId || uniqueIds.length === 0) return 0;

    const refs = uniqueIds.map((id) => doc(db, COLLECTIONS.notifications, id));
    await commitNotificationUpdatesInBatches(refs, {
        read: true,
        readAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
    });
    return uniqueIds.length;
};

/**
 * Event-aware notification read-state synchronization.
 * Queries ONLY the authenticated user's unread notifications (using existing recipientId + read index),
 * matches strictly against the provided event criteria, and commits atomic batch read updates.
 * Deduplicates concurrent in-flight syncs for the same event to prevent redundant Firestore writes.
 */
export const syncNotificationsReadByEvent = async (
    userId: string,
    criteria: NotificationEventMatchCriteria,
): Promise<string[]> => {
    if (!userId) return [];

    const syncKey = buildEventSyncKey(userId, criteria);
    const existing = inFlightEventSyncs.get(syncKey);
    if (existing) return existing;

    const task = (async (): Promise<string[]> => {
        try {
            const q = query(
                collection(db, COLLECTIONS.notifications),
                where('recipientId', '==', userId),
                where('read', '==', false),
            );
            const snap = await getDocs(q);
            if (snap.empty) return [];

            const matchedRefs: DocumentReference<DocumentData>[] = [];
            const matchedIds: string[] = [];

            for (const docSnap of snap.docs) {
                const normalized = normalizeNotification(docSnap.id, docSnap.data());
                if (normalized.recipientId !== userId) continue;
                if (doesNotificationMatchEvent(normalized, criteria)) {
                    matchedRefs.push(docSnap.ref);
                    matchedIds.push(docSnap.id);
                }
            }

            if (matchedRefs.length === 0) return [];

            await commitNotificationUpdatesInBatches(matchedRefs, {
                read: true,
                readAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
            });

            return matchedIds;
        } catch (err) {
            console.warn('[NOTIF_EVENT_SYNC_WARN]', err);
            return [];
        } finally {
            inFlightEventSyncs.delete(syncKey);
        }
    })();

    inFlightEventSyncs.set(syncKey, task);
    return task;
};

/**
 * Creates and persists a new notification document.
 * Enforces security invariants:
 * - Prevents users from notifying themselves (recipientId === actorId)
 * - Uses server timestamps
 * - Uses optional stable IDs to prevent duplicate notification events
 */
export const sendNotification = async (input: CreateNotificationInput): Promise<string | null> => {
    const {
        id,
        recipientId,
        actorId,
        actorName,
        actorAvatar,
        actorUsername,
        type,
        title,
        body,
        targetType,
        targetId,
        metadata,
    } = input;

    if (!recipientId) {
        console.warn('[NOTIF_SEND_WARN] Missing recipientId');
        return null;
    }

    // Never notify the user about actions they performed themselves
    if (actorId && actorId === recipientId) {
        return null;
    }

    const cleanTitle = title.trim();
    const cleanBody = body.trim();
    if (!cleanTitle || !cleanBody) {
        return null;
    }

    const notificationId = id || `notif_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
    const notifRef = doc(db, COLLECTIONS.notifications, notificationId);

    const notificationData = sanitizeForFirestore({
        recipientId,
        actorId: actorId || null,
        senderId: actorId || null,
        actorName: actorName || null,
        actorAvatar: actorAvatar || null,
        actorUsername: actorUsername || null,
        type,
        title: cleanTitle,
        body: cleanBody,
        message: cleanBody,
        read: false,
        readAt: null,
        targetType: targetType || null,
        targetId: targetId || null,
        metadata: metadata || {},
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
    });

    try {
        await setDoc(notifRef, notificationData, { merge: true });
        return notificationId;
    } catch (err) {
        console.error('[NOTIF_SEND_ERROR] Failed to write notification:', err);
        return null;
    }
};

/**
 * Real-time subscription to unread notification count for the authenticated user.
 */
export const subscribeToUnreadNotificationCount = (
    userId: string,
    onCountChange: (count: number) => void,
    onError?: (err: any) => void
): (() => void) => {
    if (!userId) {
        onCountChange(0);
        return () => {};
    }

    const q = query(
        collection(db, COLLECTIONS.notifications),
        where('recipientId', '==', userId),
        where('read', '==', false)
    );

    return onSnapshot(
        q,
        (snapshot) => {
            onCountChange(snapshot.docs.length);
        },
        (err) => {
            console.warn('[NOTIF_UNREAD_COUNT_WARN]', err);
            onError?.(err);
        }
    );
};

/**
 * Real-time subscription to user notifications with filtering, limit support, and clean fallback teardown.
 */
export const subscribeToUserNotifications = (
    userId: string,
    options: SubscribeNotificationsOptions = {},
    onUpdate: (notifications: InvoxNotification[]) => void,
    onError?: (err: any) => void
): (() => void) => {
    if (!userId) {
        onUpdate([]);
        return () => {};
    }

    const limitCount = options.limitCount || 50;
    const filter = options.filter || 'all';
    let isUnsubscribed = false;
    let activeUnsub: (() => void) | null = null;

    const q =
        filter === 'unread'
            ? query(
                  collection(db, COLLECTIONS.notifications),
                  where('recipientId', '==', userId),
                  where('read', '==', false),
                  orderBy('createdAt', 'desc'),
                  limit(limitCount),
              )
            : query(
                  collection(db, COLLECTIONS.notifications),
                  where('recipientId', '==', userId),
                  orderBy('createdAt', 'desc'),
                  limit(limitCount),
              );

    activeUnsub = onSnapshot(
        q,
        (snapshot) => {
            if (isUnsubscribed) return;
            const list: InvoxNotification[] = snapshot.docs.map((d) =>
                normalizeNotification(d.id, d.data())
            );
            onUpdate(list);
        },
        (err) => {
            if (isUnsubscribed) return;
            console.warn('[SUBSCRIBE_NOTIFICATIONS_FALLBACK]', err);
            // Tear down primary listener before attaching fallback
            activeUnsub?.();
            activeUnsub = null;

            const fallbackQuery = query(
                collection(db, COLLECTIONS.notifications),
                where('recipientId', '==', userId),
                limit(limitCount)
            );

            activeUnsub = onSnapshot(
                fallbackQuery,
                (fbSnap) => {
                    if (isUnsubscribed) return;
                    let list: InvoxNotification[] = fbSnap.docs.map((d) =>
                        normalizeNotification(d.id, d.data())
                    );
                    if (filter === 'unread') {
                        list = list.filter((n) => !n.read);
                    }
                    list.sort((a, b) => {
                        const getT = (val: any) => {
                            if (!val) return 0;
                            if (typeof val.toDate === 'function') return val.toDate().getTime();
                            if (val instanceof Date) return val.getTime();
                            return new Date(val).getTime() || 0;
                        };
                        return getT(b.createdAt) - getT(a.createdAt);
                    });
                    onUpdate(list);
                },
                (fbErr) => {
                    if (isUnsubscribed) return;
                    console.error('[NOTIFICATIONS_SUBSCRIPTION_ERROR]', fbErr);
                    onError?.(fbErr);
                }
            );
        }
    );

    return () => {
        isUnsubscribed = true;
        activeUnsub?.();
        activeUnsub = null;
    };
};

/**
 * Fetches a paginated slice of notifications.
 */
export const fetchNotificationsHistory = async (
    userId: string,
    filter: 'all' | 'unread' = 'all',
    pageSize = 20,
    lastDocSnapshot?: QueryDocumentSnapshot<DocumentData> | null
): Promise<{
    notifications: InvoxNotification[];
    lastDoc: QueryDocumentSnapshot<DocumentData> | null;
    hasMore: boolean;
}> => {
    if (!userId) {
        return { notifications: [], lastDoc: null, hasMore: false };
    }

    const constraints: any[] = [
        where('recipientId', '==', userId),
    ];

    if (filter === 'unread') {
        constraints.push(where('read', '==', false));
    }

    constraints.push(orderBy('createdAt', 'desc'));

    if (lastDocSnapshot) {
        constraints.push(startAfter(lastDocSnapshot));
    }

    constraints.push(limit(pageSize + 1));

    try {
        const q = query(collection(db, COLLECTIONS.notifications), ...constraints);
        const snap = await getDocs(q);

        const hasMore = snap.docs.length > pageSize;
        const validDocs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
        const notifications = validDocs.map((d) => normalizeNotification(d.id, d.data()));
        const lastDoc = validDocs.length > 0 ? validDocs[validDocs.length - 1] : null;

        return { notifications, lastDoc, hasMore };
    } catch (e) {
        console.warn('[FETCH_NOTIFICATIONS_HISTORY_FALLBACK]', e);
        const simpleQ = query(
            collection(db, COLLECTIONS.notifications),
            where('recipientId', '==', userId),
            limit(pageSize)
        );
        const fallbackSnap = await getDocs(simpleQ);
        let notifications = fallbackSnap.docs.map((d) => normalizeNotification(d.id, d.data()));
        if (filter === 'unread') {
            notifications = notifications.filter((n) => !n.read);
        }
        notifications.sort((a, b) => {
            const getT = (val: any) => {
                if (!val) return 0;
                if (typeof val.toDate === 'function') return val.toDate().getTime();
                if (val instanceof Date) return val.getTime();
                return new Date(val).getTime() || 0;
            };
            return getT(b.createdAt) - getT(a.createdAt);
        });

        return {
            notifications,
            lastDoc: null,
            hasMore: false,
        };
    }
};

/**
 * Marks a single notification as read in persistent Firestore storage.
 */
export const markNotificationAsRead = async (notificationId: string): Promise<void> => {
    if (!notificationId) return;
    try {
        const notifRef = doc(db, COLLECTIONS.notifications, notificationId);
        await updateDoc(notifRef, {
            read: true,
            readAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
        });
    } catch (err) {
        console.error('[MARK_NOTIF_READ_ERROR]', err);
        throw err;
    }
};

/**
 * Marks all unread notifications for a user as read using chunked atomic batches.
 */
export const markAllNotificationsAsRead = async (userId: string): Promise<number> => {
    if (!userId) return 0;

    try {
        const q = query(
            collection(db, COLLECTIONS.notifications),
            where('recipientId', '==', userId),
            where('read', '==', false)
        );
        const snap = await getDocs(q);
        if (snap.empty) return 0;

        await commitNotificationUpdatesInBatches(
            snap.docs.map((d) => d.ref),
            {
                read: true,
                readAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
            },
        );
        return snap.docs.length;
    } catch (err) {
        console.error('[MARK_ALL_NOTIFS_READ_ERROR]', err);
        throw err;
    }
};

/**
 * Deletes a single notification from Firestore without affecting underlying events.
 */
export const deleteNotification = async (notificationId: string): Promise<void> => {
    if (!notificationId) return;
    try {
        const notifRef = doc(db, COLLECTIONS.notifications, notificationId);
        await deleteDoc(notifRef);
    } catch (err) {
        console.error('[DELETE_NOTIF_ERROR]', err);
        throw err;
    }
};

/**
 * Deletes all read notifications for a user using chunked atomic batches.
 * Preserves all unread notifications and never modifies underlying events.
 */
export const clearReadNotifications = async (userId: string): Promise<number> => {
    if (!userId) return 0;

    try {
        const q = query(
            collection(db, COLLECTIONS.notifications),
            where('recipientId', '==', userId),
            where('read', '==', true)
        );
        const snap = await getDocs(q);
        if (snap.empty) return 0;

        await commitNotificationDeletesInBatches(snap.docs.map((d) => d.ref));
        return snap.docs.length;
    } catch (err) {
        console.error('[CLEAR_READ_NOTIFS_ERROR]', err);
        throw err;
    }
};
