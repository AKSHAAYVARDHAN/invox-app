import React, { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useAuth } from './AuthContext';
import {
    subscribeToUnreadNotificationCount,
    subscribeToUserNotifications,
    fetchNotificationsHistory,
    markNotificationAsRead as apiMarkAsRead,
    markNotificationIdsAsRead as apiMarkIdsAsRead,
    markAllNotificationsAsRead as apiMarkAllAsRead,
    deleteNotification as apiDeleteNotification,
    clearReadNotifications as apiClearReadNotifications,
    getMatchingActiveViewNotificationIds,
} from '../services/notificationService';
import type { InvoxNotification } from '../types';
import type { QueryDocumentSnapshot, DocumentData } from 'firebase/firestore';

export type NotificationCategoryFilter = 'ALL' | 'MESSAGES' | 'TEAMS' | 'COLLABS' | 'CONNECTIONS';

export const matchesNotificationCategory = (
    notif: InvoxNotification,
    category: NotificationCategoryFilter
): boolean => {
    if (category === 'ALL') return true;
    const type = notif.type || '';
    const targetType = notif.targetType;

    if (category === 'MESSAGES') {
        return type.includes('message') || targetType === 'message';
    }
    if (category === 'TEAMS') {
        return type.includes('team') || targetType === 'team';
    }
    if (category === 'COLLABS') {
        return type.includes('collab') || targetType === 'application' || targetType === 'collab';
    }
    if (category === 'CONNECTIONS') {
        return type.includes('connection') || targetType === 'profile';
    }
    return true;
};

export const matchesNotificationSearch = (
    notif: InvoxNotification,
    rawQuery: string
): boolean => {
    const query = rawQuery.trim().toLowerCase();
    if (!query) return true;

    const haystacks = [
        notif.actorName,
        notif.actorUsername,
        notif.title,
        notif.body,
        notif.message,
    ];

    return haystacks.some(
        (field) => typeof field === 'string' && field.toLowerCase().includes(query)
    );
};

interface NotificationContextType {
    unreadCount: number;
    readCount: number;
    notifications: InvoxNotification[];
    loading: boolean;
    error: string | null;
    filter: 'all' | 'unread';
    setFilter: (filter: 'all' | 'unread') => void;
    categoryFilter: NotificationCategoryFilter;
    setCategoryFilter: (category: NotificationCategoryFilter) => void;
    searchQuery: string;
    debouncedSearchQuery: string;
    setSearchQuery: (query: string) => void;
    clearSearch: () => void;
    markAsRead: (notificationId: string) => Promise<void>;
    markAllAsRead: () => Promise<void>;
    deleteNotification: (notificationId: string) => Promise<void>;
    clearAllRead: () => Promise<number>;
    refresh: () => Promise<void>;
    loadMore: () => Promise<void>;
    hasMore: boolean;
    loadingMore: boolean;
}

const INITIAL_STREAM_LIMIT = 60;

const NotificationContext = createContext<NotificationContextType | undefined>(undefined);

export const NotificationProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const { currentUser } = useAuth();
    const userId = currentUser?.uid;

    const [unreadCount, setUnreadCount] = useState<number>(0);
    const [notifications, setNotifications] = useState<InvoxNotification[]>([]);
    const [loading, setLoading] = useState<boolean>(true);
    const [error, setError] = useState<string | null>(null);
    const [filter, setFilter] = useState<'all' | 'unread'>('all');
    const [categoryFilter, setCategoryFilter] = useState<NotificationCategoryFilter>('ALL');
    const [searchQuery, setSearchQuery] = useState<string>('');
    const [debouncedSearchQuery, setDebouncedSearchQuery] = useState<string>('');
    const [lastDoc, setLastDoc] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
    const [hasMore, setHasMore] = useState<boolean>(false);
    const [loadingMore, setLoadingMore] = useState<boolean>(false);

    // Debounce search input; clear immediately when emptied
    useEffect(() => {
        if (!searchQuery.trim()) {
            setDebouncedSearchQuery('');
            return;
        }
        const timer = window.setTimeout(() => {
            setDebouncedSearchQuery(searchQuery);
        }, 180);
        return () => window.clearTimeout(timer);
    }, [searchQuery]);

    const clearSearch = useCallback(() => {
        setSearchQuery('');
        setDebouncedSearchQuery('');
    }, []);

    // Prevent redundant auto-reconciliation writes while Firestore snapshots settle
    const autoReconcilingIdsRef = useRef<Set<string>>(new Set());
    const notificationsRef = useRef<InvoxNotification[]>([]);
    notificationsRef.current = notifications;

    // 1. Real-time subscription to unread count for sidebar / header
    useEffect(() => {
        if (!userId) {
            setUnreadCount(0);
            return;
        }

        const unsubscribe = subscribeToUnreadNotificationCount(
            userId,
            (count) => {
                setUnreadCount(count);
            },
            (err) => {
                console.warn('[NOTIF_CONTEXT_COUNT_ERROR]', err);
            }
        );

        return () => {
            unsubscribe();
        };
    }, [userId]);

    // 2. Single persistent real-time subscription to user notifications (no re-subscribe flicker on tab switch)
    useEffect(() => {
        if (!userId) {
            setNotifications([]);
            setLoading(false);
            setError(null);
            setHasMore(false);
            setLastDoc(null);
            setSearchQuery('');
            setDebouncedSearchQuery('');
            setCategoryFilter('ALL');
            autoReconcilingIdsRef.current.clear();
            return;
        }

        setLoading(true);
        setError(null);

        const unsubscribe = subscribeToUserNotifications(
            userId,
            { filter: 'all', limitCount: INITIAL_STREAM_LIMIT },
            (items) => {
                setNotifications(items);
                setLoading(false);
                setError(null);
                setHasMore(items.length >= INITIAL_STREAM_LIMIT);

                // Reconcile any late-arriving unread notifications for an already-open visible conversation/team
                const isDocVisible = typeof document === 'undefined' || document.visibilityState === 'visible';
                if (isDocVisible) {
                    const matchedIds = getMatchingActiveViewNotificationIds(items).filter(
                        (id) => !autoReconcilingIdsRef.current.has(id)
                    );
                    if (matchedIds.length > 0) {
                        matchedIds.forEach((id) => autoReconcilingIdsRef.current.add(id));
                        apiMarkIdsAsRead(userId, matchedIds)
                            .catch((err) => console.warn('[NOTIF_ACTIVE_VIEW_RECONCILE_WARN]', err))
                            .finally(() => {
                                setTimeout(() => {
                                    matchedIds.forEach((id) => autoReconcilingIdsRef.current.delete(id));
                                }, 2500);
                            });
                    }
                }
            },
            (err) => {
                console.error('[NOTIF_CONTEXT_SUB_ERROR]', err);
                setError('Failed to load real-time notifications. Click retry to reconnect.');
                setLoading(false);
            }
        );

        return () => {
            unsubscribe();
        };
    }, [userId]);

    // Mark single notification as read (only decrements optimistic count if actually unread)
    const markAsRead = useCallback(async (notificationId: string) => {
        if (!notificationId) return;

        const target = notificationsRef.current.find((n) => n.id === notificationId);
        if (target?.read) return;

        setError(null);
        setNotifications((prev) =>
            prev.map((n) =>
                n.id === notificationId
                    ? { ...n, read: true, readAt: new Date() }
                    : n
            )
        );
        if (target && !target.read) {
            setUnreadCount((prev) => Math.max(0, prev - 1));
        }

        try {
            await apiMarkAsRead(notificationId);
        } catch (err) {
            console.error('[NOTIF_MARK_READ_FAILED]', err);
            setError('Could not update notification read state. Please try again.');
            if (target && !target.read) {
                setNotifications((prev) =>
                    prev.map((n) =>
                        n.id === notificationId ? { ...n, read: false, readAt: null } : n
                    )
                );
                setUnreadCount((prev) => prev + 1);
            }
        }
    }, []);

    // Mark all notifications as read
    const markAllAsRead = useCallback(async () => {
        if (!userId) return;

        const previousNotifications = notificationsRef.current;
        const hasAnyUnread = unreadCount > 0 || previousNotifications.some((n) => !n.read);
        if (!hasAnyUnread) return;

        setError(null);
        const now = new Date();
        setNotifications((prev) =>
            prev.map((n) => (n.read ? n : { ...n, read: true, readAt: now }))
        );
        setUnreadCount(0);

        try {
            await apiMarkAllAsRead(userId);
        } catch (err) {
            console.error('[NOTIF_MARK_ALL_FAILED]', err);
            setError('Failed to mark all notifications as read. Please retry.');
            setNotifications(previousNotifications);
        }
    }, [userId, unreadCount]);

    // Delete single notification (never deletes underlying message, conversation, or connection)
    const deleteNotification = useCallback(async (notificationId: string) => {
        if (!notificationId) return;

        const previousNotifications = notificationsRef.current;
        const target = previousNotifications.find((n) => n.id === notificationId);

        setError(null);
        if (target && !target.read) {
            setUnreadCount((prev) => Math.max(0, prev - 1));
        }

        setNotifications((prev) => prev.filter((n) => n.id !== notificationId));

        try {
            await apiDeleteNotification(notificationId);
        } catch (err) {
            console.error('[NOTIF_DELETE_FAILED]', err);
            setError('Failed to delete notification. Please retry.');
            setNotifications(previousNotifications);
            if (target && !target.read) {
                setUnreadCount((prev) => prev + 1);
            }
        }
    }, []);

    // Clear all read notifications (preserves all unread notifications)
    const clearAllRead = useCallback(async (): Promise<number> => {
        if (!userId) return 0;

        const previousNotifications = notificationsRef.current;
        const localReadCount = previousNotifications.filter((n) => n.read).length;

        setError(null);
        setNotifications((prev) => prev.filter((n) => !n.read));

        try {
            await apiClearReadNotifications(userId);
            return localReadCount;
        } catch (err) {
            console.error('[NOTIF_CLEAR_READ_FAILED]', err);
            setError('Failed to clear read notifications. Please retry.');
            setNotifications(previousNotifications);
            return 0;
        }
    }, [userId]);

    // Manual refresh
    const refresh = useCallback(async () => {
        if (!userId) return;
        setLoading(true);
        setError(null);
        try {
            const res = await fetchNotificationsHistory(userId, 'all', INITIAL_STREAM_LIMIT, null);
            setNotifications(res.notifications);
            setLastDoc(res.lastDoc);
            setHasMore(res.hasMore);
        } catch (err: any) {
            setError(err?.message || 'Failed to refresh notifications');
        } finally {
            setLoading(false);
        }
    }, [userId]);

    // Load more history
    const loadMore = useCallback(async () => {
        if (!userId || loadingMore || !hasMore) return;
        setLoadingMore(true);

        try {
            const res = await fetchNotificationsHistory(userId, 'all', 25, lastDoc);
            if (res.notifications.length > 0) {
                setNotifications((prev) => {
                    const existingIds = new Set(prev.map((n) => n.id));
                    const newItems = res.notifications.filter((n) => !existingIds.has(n.id));
                    return [...prev, ...newItems];
                });
                setLastDoc(res.lastDoc);
                setHasMore(res.hasMore);
            } else {
                setHasMore(false);
            }
        } catch (err) {
            console.error('[LOAD_MORE_NOTIFS_ERROR]', err);
        } finally {
            setLoadingMore(false);
        }
    }, [userId, hasMore, lastDoc, loadingMore]);

    const readCount = useMemo(
        () => notifications.reduce((acc, n) => acc + (n.read ? 1 : 0), 0),
        [notifications]
    );

    const value = useMemo<NotificationContextType>(() => ({
        unreadCount,
        readCount,
        notifications,
        loading,
        error,
        filter,
        setFilter,
        categoryFilter,
        setCategoryFilter,
        searchQuery,
        debouncedSearchQuery,
        setSearchQuery,
        clearSearch,
        markAsRead,
        markAllAsRead,
        deleteNotification,
        clearAllRead,
        refresh,
        loadMore,
        hasMore,
        loadingMore,
    }), [
        unreadCount,
        readCount,
        notifications,
        loading,
        error,
        filter,
        categoryFilter,
        searchQuery,
        debouncedSearchQuery,
        clearSearch,
        markAsRead,
        markAllAsRead,
        deleteNotification,
        clearAllRead,
        refresh,
        loadMore,
        hasMore,
        loadingMore,
    ]);

    return (
        <NotificationContext.Provider value={value}>
            {children}
        </NotificationContext.Provider>
    );
};

export const useNotifications = () => {
    const context = useContext(NotificationContext);
    if (!context) {
        throw new Error('useNotifications must be used within a NotificationProvider');
    }
    return context;
};
