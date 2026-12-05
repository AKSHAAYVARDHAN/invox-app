import React, { useState, useMemo, useEffect } from 'react';
import { useNavigate, useOutletContext } from 'react-router-dom';
import {
    useNotifications,
    matchesNotificationCategory,
    matchesNotificationSearch,
} from '../contexts/NotificationContext';
import NotificationControlCenter from '../components/notifications/NotificationControlCenter';
import { formatRelativeTime } from '../utils/dateUtils';
import { handleImageError } from '../components/utils/imageUtils';
import {
    BellIcon,
    ChatBubbleBottomCenterTextIcon,
    UsersIcon,
    BriefcaseIcon,
    CheckIcon,
    TrashIcon,
    GlobeAltIcon,
} from '../components/ui/Icons';
import type { InvoxNotification } from '../types';

/**
 * Resolves the exact INVOX destination route for a notification, properly distinguishing
 * Hub Comrades, Hub Crews, Spotlight Inbox, Spotlight Teams, Collabs, and Profiles.
 */
export const resolveNotificationRoute = (notif: InvoxNotification): string => {
    const type = notif.type || '';
    const targetType = notif.targetType;
    const meta = notif.metadata || {};

    // 1. Team & Crew notifications (check BEFORE message_direct because Hub Crew messages use type: 'message_direct' + targetType: 'team')
    const isTeamEvent =
        targetType === 'team' ||
        type === 'message_team' ||
        type === 'team_invite_received' ||
        type === 'team_member_joined' ||
        type === 'team_invite_accepted' ||
        type === 'team_join_request' ||
        type === 'team_join_approved' ||
        type === 'team_join_rejected' ||
        Boolean(meta.teamId && !meta.conversationId);

    if (isTeamEvent) {
        const teamId = String(meta.teamId || notif.targetId || '').trim();
        const inviteToken = String(meta.inviteToken || '').trim();
        const isHubCrew =
            meta.environment === 'hub' ||
            meta.scope === 'hub_crews' ||
            teamId.startsWith('crew_');

        if (isHubCrew) {
            if (teamId && inviteToken) {
                return `/hub?view=crew&crewId=${encodeURIComponent(teamId)}&invite=${encodeURIComponent(inviteToken)}`;
            }
            if (teamId) {
                return `/hub?view=crew&crewId=${encodeURIComponent(teamId)}`;
            }
            return '/hub?view=crew';
        }

        if (type === 'team_invite_received' && teamId && inviteToken) {
            return `/spotlight?tab=Collabs&collabView=teams&teamId=${encodeURIComponent(teamId)}&invite=${encodeURIComponent(inviteToken)}`;
        }
        if (teamId) {
            return `/spotlight?tab=Collabs&collabView=teams&teamId=${encodeURIComponent(teamId)}`;
        }
        return '/spotlight?tab=Collabs&collabView=teams';
    }

    // 2. Direct / Comrades / Collab inbox messages
    if (targetType === 'message' || type === 'message_direct' || type === 'collab_message') {
        const convId = String(meta.conversationId || notif.targetId || '').trim();
        const isHubComrade =
            meta.environment === 'hub' ||
            meta.scope === 'hub_comrades' ||
            convId.startsWith('hub_comrade_') ||
            convId.startsWith('direct_');

        if (isHubComrade) {
            return convId
                ? `/hub?view=comrades&conversationId=${encodeURIComponent(convId)}`
                : '/hub?view=comrades';
        }

        return convId
            ? `/spotlight?tab=Collabs&collabView=messages&conversationId=${encodeURIComponent(convId)}`
            : '/spotlight?tab=Collabs&collabView=messages';
    }

    // 3. Collaboration applications
    if (type === 'collab_application') {
        return '/spotlight?tab=Collabs&collabView=applications';
    }

    if (type === 'collab_accepted' || type === 'collab_declined') {
        return '/applications';
    }

    // 4. Connections & Profiles
    if (targetType === 'profile' || type === 'connection_request' || type === 'connection_accepted') {
        const targetUid = String(meta.userId || notif.actorId || notif.targetId || '').trim();
        return targetUid ? `/profile/${encodeURIComponent(targetUid)}` : '/profile';
    }

    if (meta.url) {
        return String(meta.url);
    }

    return '/explore';
};

export const NotificationsPage: React.FC = () => {
    const navigate = useNavigate();
    const outletContext = useOutletContext<{
        setRightSidebarVariant?: (variant: string) => void;
    } | null>() ?? {};
    const { setRightSidebarVariant } = outletContext;

    const {
        notifications,
        unreadCount,
        readCount,
        loading,
        error,
        filter,
        setFilter,
        categoryFilter,
        setCategoryFilter,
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
    } = useNotifications();

    const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);
    const [isMarkingAll, setIsMarkingAll] = useState<boolean>(false);
    const [confirmClearRead, setConfirmClearRead] = useState<boolean>(false);
    const [isClearingRead, setIsClearingRead] = useState<boolean>(false);
    const [statusMessage, setStatusMessage] = useState<string | null>(null);

    // Activate Notification Control Center in the right sidebar on mount
    useEffect(() => {
        setRightSidebarVariant?.('notifications');
        return () => {
            setRightSidebarVariant?.('default');
            clearSearch();
        };
    }, [setRightSidebarVariant, clearSearch]);

    // Auto-dismiss transient confirmation status banner
    useEffect(() => {
        if (!statusMessage) return;
        const timer = setTimeout(() => setStatusMessage(null), 3200);
        return () => clearTimeout(timer);
    }, [statusMessage]);

    // Cancel clear-read confirmation automatically if read count drops to 0
    useEffect(() => {
        if (readCount === 0 && confirmClearRead) {
            setConfirmClearRead(false);
        }
    }, [readCount, confirmClearRead]);

    const hasActiveSearch = debouncedSearchQuery.trim().length > 0;

    // Filter notifications by tab, shared category filter, and real-time search query
    const displayedNotifications = useMemo(() => {
        return notifications.filter((n) => {
            if (filter === 'unread' && n.read) return false;
            if (!matchesNotificationCategory(n, categoryFilter)) return false;
            if (!matchesNotificationSearch(n, debouncedSearchQuery)) return false;
            return true;
        });
    }, [notifications, filter, categoryFilter, debouncedSearchQuery]);

    // Handle clicking a notification to mark as read and navigate cleanly to its source event
    const handleNotificationClick = async (notif: InvoxNotification, e?: React.MouseEvent) => {
        if (e) {
            e.preventDefault();
        }

        if (!notif.read) {
            markAsRead(notif.id).catch(() => {});
        }

        const destination = resolveNotificationRoute(notif);
        navigate(destination);
    };

    const handleMarkAllAsRead = async () => {
        if (isMarkingAll || unreadCount === 0) return;
        setIsMarkingAll(true);
        try {
            await markAllAsRead();
            setStatusMessage('All notifications marked as read.');
        } finally {
            setIsMarkingAll(false);
        }
    };

    const handleConfirmClearRead = async () => {
        if (isClearingRead || readCount === 0) return;
        setIsClearingRead(true);
        try {
            const cleared = await clearAllRead();
            setConfirmClearRead(false);
            if (cleared > 0) {
                setStatusMessage(`Cleared ${cleared} read ${cleared === 1 ? 'notification' : 'notifications'}. Unread signals preserved.`);
            }
        } finally {
            setIsClearingRead(false);
        }
    };

    // Render type-specific icon and accent
    const renderTypeIcon = (notif: InvoxNotification, isUnread: boolean) => {
        const type = notif.type;
        const targetType = notif.targetType;
        const dim = isUnread ? '' : 'opacity-70';

        if (targetType === 'team' || type.includes('team')) {
            return (
                <div className={`w-8 h-8 rounded-none bg-emerald-950/40 border border-emerald-800/80 text-emerald-400 flex items-center justify-center shrink-0 ${dim}`}>
                    <UsersIcon className="w-4 h-4" />
                </div>
            );
        }

        if (targetType === 'message' || type.includes('message')) {
            return (
                <div className={`w-8 h-8 rounded-none bg-cyan-950/40 border border-cyan-800/80 text-cyan-400 flex items-center justify-center shrink-0 ${dim}`}>
                    <ChatBubbleBottomCenterTextIcon className="w-4 h-4" />
                </div>
            );
        }

        if (type.includes('collab') || targetType === 'application') {
            return (
                <div className={`w-8 h-8 rounded-none bg-amber-950/40 border border-amber-800/80 text-amber-400 flex items-center justify-center shrink-0 ${dim}`}>
                    <BriefcaseIcon className="w-4 h-4" />
                </div>
            );
        }

        if (type.includes('connection') || targetType === 'profile') {
            return (
                <div className={`w-8 h-8 rounded-none bg-purple-950/40 border border-purple-800/80 text-purple-400 flex items-center justify-center shrink-0 ${dim}`}>
                    <GlobeAltIcon className="w-4 h-4" />
                </div>
            );
        }

        return (
            <div className={`w-8 h-8 rounded-none bg-zinc-900 border border-zinc-700 text-zinc-400 flex items-center justify-center shrink-0 ${dim}`}>
                <BellIcon className="w-4 h-4" />
            </div>
        );
    };

    // Action button label
    const getActionLabel = (notif: InvoxNotification): string => {
        const type = notif.type;
        const targetType = notif.targetType;
        const meta = notif.metadata || {};

        if (targetType === 'team' || type.includes('team')) {
            if (type === 'message_team' || type === 'message_direct') {
                return meta.environment === 'hub' || meta.scope === 'hub_crews' ? 'OPEN CREW' : 'OPEN TEAM';
            }
            return 'VIEW TEAM';
        }
        if (targetType === 'message' || type.includes('message')) return 'OPEN CHAT';
        if (type === 'collab_application') return 'VIEW APPS';
        if (type === 'collab_accepted' || type === 'collab_declined') return 'MY STATUS';
        if (type.includes('connection') || targetType === 'profile') return 'VIEW PROFILE';
        return 'VIEW';
    };

    return (
        <div className="w-full min-w-0 font-mono text-zinc-200 space-y-6 pb-12 max-w-4xl mx-auto">
            {/* Top Header */}
            <div className="bg-[#0c0c0e] border border-zinc-800/90 p-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-zinc-800/80 pb-4">
                    <div>
                        <div className="flex items-center gap-2 mb-1">
                            <span className={`w-2 h-2 ${unreadCount > 0 ? 'bg-rose-500' : 'bg-zinc-600'}`}></span>
                            <span className="text-[10px] text-zinc-500 uppercase tracking-widest">// TELEMETRY_FEED</span>
                        </div>
                        <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight uppercase flex items-center gap-3">
                            <span>NOTIFICATIONS</span>
                            {unreadCount > 0 && (
                                <span className="text-xs px-2 py-0.5 bg-rose-500/10 text-rose-400 border border-rose-500/30 tabular-nums">
                                    {unreadCount} UNREAD
                                </span>
                            )}
                        </h1>
                    </div>

                    {/* Global Actions */}
                    <div className="flex flex-wrap items-center gap-2">
                        {unreadCount > 0 && (
                            <button
                                onClick={handleMarkAllAsRead}
                                disabled={isMarkingAll}
                                className="px-3 py-1.5 bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 hover:border-zinc-500 text-xs font-bold text-zinc-200 transition-colors flex items-center gap-1.5 disabled:opacity-50"
                                title="Mark all notifications as read"
                            >
                                <CheckIcon className="w-3.5 h-3.5 text-emerald-400" />
                                <span>{isMarkingAll ? 'UPDATING...' : 'MARK ALL AS READ'}</span>
                            </button>
                        )}

                        {confirmClearRead ? (
                            <div className="flex items-center gap-1.5">
                                <button
                                    onClick={handleConfirmClearRead}
                                    disabled={isClearingRead}
                                    className="px-3 py-1.5 bg-rose-950/60 hover:bg-rose-900/70 border border-rose-700 text-xs font-bold text-rose-200 transition-colors disabled:opacity-50 tabular-nums"
                                    title="Confirm removing read notifications (unread signals are preserved)"
                                >
                                    {isClearingRead ? 'CLEARING...' : `CONFIRM CLEAR (${readCount})`}
                                </button>
                                <button
                                    onClick={() => setConfirmClearRead(false)}
                                    disabled={isClearingRead}
                                    className="px-2.5 py-1.5 bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs text-zinc-400 hover:text-zinc-200 transition-colors"
                                >
                                    CANCEL
                                </button>
                            </div>
                        ) : (
                            <button
                                onClick={() => setConfirmClearRead(true)}
                                disabled={readCount === 0}
                                className="px-3 py-1.5 bg-zinc-900/60 hover:bg-zinc-900 border border-zinc-800 hover:border-zinc-700 text-xs text-zinc-400 hover:text-zinc-200 transition-colors flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed"
                                title={readCount > 0 ? 'Clear all read signals (preserves unread)' : 'No read notifications to clear'}
                            >
                                <TrashIcon className="w-3.5 h-3.5" />
                                <span>CLEAR READ</span>
                            </button>
                        )}
                    </div>
                </div>

                {/* Filters Row */}
                <div className="pt-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
                    {/* All vs Unread Tabs */}
                    <div className="flex items-center gap-1">
                        <button
                            onClick={() => setFilter('all')}
                            className={`px-3.5 py-1.5 text-xs font-bold uppercase tracking-wider border transition-colors ${
                                filter === 'all'
                                    ? 'bg-zinc-800 text-white border-zinc-600'
                                    : 'bg-zinc-950/60 text-zinc-400 border-zinc-800 hover:text-white hover:border-zinc-700'
                            }`}
                        >
                            ALL (<span className="tabular-nums">{notifications.length}</span>)
                        </button>
                        <button
                            onClick={() => setFilter('unread')}
                            className={`px-3.5 py-1.5 text-xs font-bold uppercase tracking-wider border transition-colors flex items-center gap-1.5 ${
                                filter === 'unread'
                                    ? 'bg-zinc-800 text-white border-zinc-600'
                                    : 'bg-zinc-950/60 text-zinc-400 border-zinc-800 hover:text-white hover:border-zinc-700'
                            }`}
                        >
                            <span>UNREAD</span>
                            {unreadCount > 0 && (
                                <span className="w-1.5 h-1.5 bg-rose-500"></span>
                            )}
                            <span className="tabular-nums">({unreadCount})</span>
                        </button>
                    </div>

                    {/* Category Filter Tabs */}
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        {(['ALL', 'MESSAGES', 'TEAMS', 'COLLABS', 'CONNECTIONS'] as const).map((cat) => (
                            <button
                                key={cat}
                                onClick={() => setCategoryFilter(cat)}
                                className={`px-2.5 py-1 border uppercase tracking-wider transition-colors ${
                                    categoryFilter === cat
                                        ? 'bg-white text-black border-white font-bold'
                                        : 'bg-zinc-900/40 text-zinc-400 border-zinc-800 hover:text-white hover:border-zinc-700'
                                }`}
                            >
                                {cat}
                            </button>
                        ))}
                    </div>
                </div>
            </div>

            {/* Tablet & Mobile Collapsible Control Center */}
            <div className="lg:hidden">
                <NotificationControlCenter mode="inline" />
            </div>

            {/* Subtle Action Feedback Banner */}
            {statusMessage && (
                <div className="bg-emerald-950/20 border border-emerald-800/60 px-4 py-2.5 text-xs text-emerald-300 flex items-center justify-between gap-3">
                    <span>// {statusMessage}</span>
                    <button
                        onClick={() => setStatusMessage(null)}
                        className="text-[10px] uppercase tracking-wider text-emerald-400/80 hover:text-emerald-200"
                    >
                        DISMISS
                    </button>
                </div>
            )}

            {/* Error State */}
            {error && (
                <div className="bg-rose-950/20 border border-rose-900/60 p-4 text-xs text-rose-300 flex items-center justify-between gap-4">
                    <span>{error}</span>
                    <button
                        onClick={refresh}
                        className="px-3 py-1 bg-rose-900/40 hover:bg-rose-900/60 border border-rose-700 text-white font-bold text-xs uppercase tracking-wider transition-colors shrink-0"
                    >
                        // RETRY_STREAM
                    </button>
                </div>
            )}

            {/* Loading State Skeleton */}
            {loading && notifications.length === 0 && (
                <div className="space-y-3">
                    {[1, 2, 3, 4].map((idx) => (
                        <div
                            key={idx}
                            className="bg-[#0c0c0e] border border-zinc-800/80 p-4 animate-pulse flex items-start gap-3.5"
                        >
                            <div className="w-8 h-8 bg-zinc-800 shrink-0"></div>
                            <div className="flex-1 space-y-2">
                                <div className="h-3 w-1/4 bg-zinc-800"></div>
                                <div className="h-4 w-3/4 bg-zinc-800"></div>
                                <div className="h-3 w-1/2 bg-zinc-900"></div>
                            </div>
                        </div>
                    ))}
                </div>
            )}

            {/* Empty State */}
            {!loading && displayedNotifications.length === 0 && (
                <div className="bg-[#0c0c0e] border border-zinc-800/80 p-12 text-center space-y-4">
                    <div className="w-12 h-12 mx-auto bg-zinc-900 border border-zinc-800 flex items-center justify-center text-zinc-500">
                        <BellIcon className="w-6 h-6" />
                    </div>
                    <div>
                        <p className="text-xs font-bold text-zinc-300 uppercase tracking-widest">
                            {hasActiveSearch
                                ? '// NO_MATCHING_SIGNALS'
                                : filter === 'unread'
                                ? '// ALL_CAUGHT_UP // NO UNREAD SIGNALS'
                                : '// RADAR_SILENT // NO NOTIFICATIONS FOUND'}
                        </p>
                        <p className="text-xs text-zinc-500 mt-1 max-w-sm mx-auto">
                            {hasActiveSearch
                                ? `No notifications matched "${debouncedSearchQuery.trim()}". Clear the search to restore your current filters.`
                                : filter === 'unread'
                                ? 'All transmission signals have been acknowledged. Check back when new messages or team activities arrive.'
                                : 'Incoming direct messages, team invites, collab status updates, and comrade connection requests will appear here.'}
                        </p>
                    </div>
                    {hasActiveSearch ? (
                        <button
                            onClick={clearSearch}
                            className="px-4 py-2 bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs font-bold uppercase tracking-wider text-white transition-colors"
                        >
                            CLEAR SEARCH
                        </button>
                    ) : filter === 'unread' && notifications.length > 0 ? (
                        <button
                            onClick={() => setFilter('all')}
                            className="px-4 py-2 bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs font-bold uppercase tracking-wider text-white transition-colors"
                        >
                            VIEW ALL ARCHIVED SIGNALS
                        </button>
                    ) : null}
                </div>
            )}

            {/* Notification Items List */}
            {displayedNotifications.length > 0 && (
                <div className="space-y-2.5">
                    {displayedNotifications.map((notif) => {
                        const isUnread = !notif.read;
                        const actionLabel = getActionLabel(notif);
                        const isBusy = actionLoadingId === notif.id;

                        return (
                            <div
                                key={notif.id}
                                onClick={(e) => handleNotificationClick(notif, e)}
                                className={`group relative border transition-colors duration-150 p-4 cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
                                    isUnread
                                        ? 'bg-zinc-900/45 border-zinc-700 hover:border-zinc-500'
                                        : 'bg-[#0a0a0c] border-zinc-800/70 opacity-75 hover:opacity-100 hover:border-zinc-700'
                                }`}
                            >
                                {/* Left indicator bar for unread signals */}
                                {isUnread && (
                                    <div className="absolute left-0 top-0 bottom-0 w-1 bg-rose-500" title="Unread signal"></div>
                                )}

                                {/* Main Content */}
                                <div className="flex items-start gap-3.5 min-w-0 flex-1 pl-1">
                                    {/* Actor photo or Type Icon */}
                                    {notif.actorAvatar ? (
                                        <div className="relative shrink-0">
                                            <img
                                                src={notif.actorAvatar}
                                                onError={handleImageError}
                                                alt={notif.actorName || 'Actor'}
                                                className={`w-9 h-9 object-cover border ${
                                                    isUnread ? 'border-zinc-600' : 'border-zinc-800 opacity-80'
                                                }`}
                                            />
                                            {isUnread && (
                                                <span className="absolute -top-1 -right-1 w-2 h-2 bg-rose-500 border border-black"></span>
                                            )}
                                        </div>
                                    ) : (
                                        <div className="relative shrink-0">
                                            {renderTypeIcon(notif, isUnread)}
                                            {isUnread && (
                                                <span className="absolute -top-1 -right-1 w-2 h-2 bg-rose-500 border border-black"></span>
                                            )}
                                        </div>
                                    )}

                                    <div className="min-w-0 flex-1">
                                        <div className="flex items-center gap-2 text-[10px] uppercase tracking-wider text-zinc-500 mb-0.5">
                                            <span className={isUnread ? 'text-zinc-300 font-bold' : 'text-zinc-500 font-medium'}>
                                                {notif.actorName ? `// ${notif.actorName.toUpperCase()}` : `// SIGNAL`}
                                            </span>
                                            <span>•</span>
                                            <span>{formatRelativeTime(notif.createdAt)}</span>
                                            {isUnread ? (
                                                <span className="text-rose-400 font-bold tracking-widest">[NEW]</span>
                                            ) : (
                                                <span className="text-zinc-600 tracking-widest">[READ]</span>
                                            )}
                                        </div>

                                        <h3 className={`text-xs tracking-tight truncate ${isUnread ? 'font-bold text-white' : 'font-medium text-zinc-400'}`}>
                                            {notif.title}
                                        </h3>

                                        <p className={`text-xs mt-1 line-clamp-2 leading-relaxed break-words font-mono ${isUnread ? 'text-zinc-300' : 'text-zinc-500'}`}>
                                            {notif.body || notif.message}
                                        </p>
                                    </div>
                                </div>

                                {/* Right Actions */}
                                <div
                                    className="flex items-center gap-2 self-end sm:self-center shrink-0 border-t sm:border-t-0 pt-2 sm:pt-0 border-zinc-800/80 w-full sm:w-auto justify-between sm:justify-end"
                                    onClick={(e) => e.stopPropagation()}
                                >
                                    {/* Contextual Action Button */}
                                    <button
                                        onClick={(e) => handleNotificationClick(notif, e)}
                                        className={`px-3 py-1.5 border text-[11px] font-bold transition-colors uppercase tracking-wider ${
                                            isUnread
                                                ? 'bg-zinc-900 hover:bg-zinc-800 border-zinc-600 hover:border-zinc-400 text-white'
                                                : 'bg-zinc-950 hover:bg-zinc-900 border-zinc-800 hover:border-zinc-600 text-zinc-300 hover:text-white'
                                        }`}
                                    >
                                        [{actionLabel} →]
                                    </button>

                                    {/* Mark as read button */}
                                    {isUnread && (
                                        <button
                                            disabled={isBusy}
                                            onClick={async (e) => {
                                                e.stopPropagation();
                                                setActionLoadingId(notif.id);
                                                try {
                                                    await markAsRead(notif.id);
                                                } finally {
                                                    setActionLoadingId(null);
                                                }
                                            }}
                                            className="p-1.5 bg-zinc-900/60 hover:bg-zinc-800 border border-zinc-800 hover:border-zinc-700 text-zinc-400 hover:text-emerald-400 transition-colors disabled:opacity-40"
                                            title="Mark as read"
                                            aria-label="Mark as read"
                                        >
                                            <CheckIcon className="w-3.5 h-3.5" />
                                        </button>
                                    )}

                                    {/* Dismiss / Delete button (only removes notification, never underlying event) */}
                                    <button
                                        disabled={isBusy}
                                        onClick={async (e) => {
                                            e.stopPropagation();
                                            setActionLoadingId(notif.id);
                                            try {
                                                await deleteNotification(notif.id);
                                            } finally {
                                                setActionLoadingId(null);
                                            }
                                        }}
                                        className="p-1.5 bg-zinc-900/60 hover:bg-zinc-800 border border-zinc-800 hover:border-zinc-700 text-zinc-500 hover:text-rose-400 transition-colors disabled:opacity-40"
                                        title="Delete notification"
                                        aria-label="Delete notification"
                                    >
                                        <TrashIcon className="w-3.5 h-3.5" />
                                    </button>
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}

            {/* Load More Pagination */}
            {hasMore && !loading && (
                <div className="pt-4 text-center">
                    <button
                        onClick={loadMore}
                        disabled={loadingMore}
                        className="px-6 py-2.5 bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 hover:border-zinc-500 text-xs font-bold text-white uppercase tracking-widest transition-colors disabled:opacity-50"
                    >
                        {loadingMore ? '// FETCHING TELEMETRY...' : '// LOAD MORE ARCHIVED SIGNALS'}
                    </button>
                </div>
            )}
        </div>
    );
};

export default NotificationsPage;
