import React, { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
    useNotifications,
    matchesNotificationCategory,
    matchesNotificationSearch,
    type NotificationCategoryFilter,
} from '../../contexts/NotificationContext';
import {
    MagnifyingGlassIcon,
    CloseIcon,
    ChevronDownIcon,
    ChevronUpIcon,
    CogIcon,
} from '../ui/Icons';

interface NotificationControlCenterProps {
    mode?: 'sidebar' | 'inline';
}

const QUICK_ACCESS_ITEMS: ReadonlyArray<{
    id: Exclude<NotificationCategoryFilter, 'ALL'>;
    label: string;
}> = [
    { id: 'MESSAGES', label: 'Messages' },
    { id: 'CONNECTIONS', label: 'Connections' },
    { id: 'TEAMS', label: 'Teams' },
    { id: 'COLLABS', label: 'Collaborations' },
];

export const NotificationControlCenter: React.FC<NotificationControlCenterProps> = ({
    mode = 'sidebar',
}) => {
    const navigate = useNavigate();
    const inputRef = useRef<HTMLInputElement>(null);
    const [isExpanded, setIsExpanded] = useState(false);

    const {
        notifications,
        unreadCount,
        filter,
        categoryFilter,
        setCategoryFilter,
        searchQuery,
        debouncedSearchQuery,
        setSearchQuery,
        clearSearch,
    } = useNotifications();

    // Derive per-category totals and live search match count from existing real-time state
    const categoryStats = useMemo(() => {
        const stats: Record<Exclude<NotificationCategoryFilter, 'ALL'>, { total: number; unread: number }> = {
            MESSAGES: { total: 0, unread: 0 },
            CONNECTIONS: { total: 0, unread: 0 },
            TEAMS: { total: 0, unread: 0 },
            COLLABS: { total: 0, unread: 0 },
        };

        for (const notif of notifications) {
            for (const item of QUICK_ACCESS_ITEMS) {
                if (matchesNotificationCategory(notif, item.id)) {
                    stats[item.id].total += 1;
                    if (!notif.read) {
                        stats[item.id].unread += 1;
                    }
                }
            }
        }

        return stats;
    }, [notifications]);

    const hasActiveSearch = searchQuery.trim().length > 0;
    const isDebouncing = searchQuery.trim() !== debouncedSearchQuery.trim();

    const searchMatchCount = useMemo(() => {
        if (!debouncedSearchQuery.trim()) return notifications.length;
        return notifications.filter((notif) => {
            if (filter === 'unread' && notif.read) return false;
            if (!matchesNotificationCategory(notif, categoryFilter)) return false;
            return matchesNotificationSearch(notif, debouncedSearchQuery);
        }).length;
    }, [notifications, filter, categoryFilter, debouncedSearchQuery]);

    const handleClearSearch = () => {
        clearSearch();
        inputRef.current?.focus();
    };

    const handleQuickAccessClick = (category: Exclude<NotificationCategoryFilter, 'ALL'>) => {
        if (categoryFilter === category) {
            setCategoryFilter('ALL');
        } else {
            setCategoryFilter(category);
        }
    };

    const panelBody = (
        <div className={mode === 'sidebar' ? 'flex-1 flex flex-col gap-5 min-h-0 overflow-y-auto no-scrollbar' : 'space-y-4'}>
            {/* 1. NOTIFICATION_SEARCH */}
            <section aria-label="Search notifications" className="space-y-2">
                <div className="relative">
                    <MagnifyingGlassIcon className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                        ref={inputRef}
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === 'Escape' && searchQuery) {
                                e.preventDefault();
                                clearSearch();
                            }
                        }}
                        placeholder="SEARCH_NOTIFICATIONS..."
                        aria-label="Search notifications"
                        className="w-full bg-[#0c0c0e] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs text-white placeholder-zinc-600 pl-8 pr-8 py-2.5 font-mono transition-colors"
                    />
                    {hasActiveSearch && (
                        <button
                            type="button"
                            onClick={handleClearSearch}
                            aria-label="Clear notification search"
                            title="Clear search"
                            className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-zinc-500 hover:text-white transition-colors cursor-pointer"
                        >
                            <CloseIcon className="w-3.5 h-3.5" />
                        </button>
                    )}
                </div>

                {hasActiveSearch && (
                    <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-zinc-500 px-0.5">
                        <span className="tabular-nums">
                            {isDebouncing
                                ? 'FILTERING...'
                                : `${searchMatchCount} ${searchMatchCount === 1 ? 'MATCH' : 'MATCHES'} IN FEED`}
                        </span>
                        <button
                            type="button"
                            onClick={handleClearSearch}
                            className="text-zinc-400 hover:text-white underline underline-offset-2 transition-colors cursor-pointer"
                        >
                            CLEAR
                        </button>
                    </div>
                )}
            </section>

            {/* 2. ACTIVITY_OVERVIEW */}
            <section aria-label="Notification activity overview" className="space-y-2">
                <div className="flex items-center justify-between">
                    <h3 className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest">
                        // ACTIVITY_OVERVIEW
                    </h3>
                </div>
                <div className="grid grid-cols-2 divide-x divide-zinc-800 bg-[#0c0c0e] border border-zinc-800">
                    <div className="px-3 py-2.5">
                        <p className="text-[10px] text-zinc-500 uppercase tracking-widest">TOTAL</p>
                        <p className="text-lg font-bold text-white tabular-nums mt-0.5 leading-tight">
                            {notifications.length}
                        </p>
                    </div>
                    <div className="px-3 py-2.5">
                        <p className="text-[10px] text-zinc-500 uppercase tracking-widest">UNREAD</p>
                        <p
                            className={`text-lg font-bold tabular-nums mt-0.5 leading-tight ${
                                unreadCount > 0 ? 'text-rose-400' : 'text-emerald-400'
                            }`}
                        >
                            {unreadCount}
                        </p>
                    </div>
                </div>
            </section>

            {/* 3. QUICK_ACCESS */}
            <section aria-label="Notification quick access filters" className="space-y-2">
                <div className="flex items-center justify-between">
                    <h3 className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest">
                        // QUICK_ACCESS
                    </h3>
                    {categoryFilter !== 'ALL' && (
                        <button
                            type="button"
                            onClick={() => setCategoryFilter('ALL')}
                            className="text-[10px] uppercase tracking-wider text-zinc-500 hover:text-white transition-colors cursor-pointer"
                        >
                            SHOW ALL
                        </button>
                    )}
                </div>

                <div className={mode === 'inline' ? 'grid grid-cols-2 gap-1.5' : 'space-y-1.5'}>
                    {QUICK_ACCESS_ITEMS.map((item) => {
                        const isSelected = categoryFilter === item.id;
                        const { total, unread } = categoryStats[item.id];

                        return (
                            <button
                                key={item.id}
                                type="button"
                                onClick={() => handleQuickAccessClick(item.id)}
                                aria-pressed={isSelected}
                                className={`w-full px-3 py-2 border text-left text-xs uppercase tracking-wider transition-colors flex items-center justify-between gap-2 cursor-pointer whitespace-nowrap ${
                                    isSelected
                                        ? 'bg-[#18181d] border-zinc-500 text-white font-bold'
                                        : 'bg-[#0c0c0e] border-zinc-800/90 text-zinc-300 hover:text-white hover:border-zinc-600'
                                }`}
                            >
                                <span className="flex items-center gap-2 min-w-0 truncate">
                                    <span
                                        aria-hidden="true"
                                        className={`text-[10px] font-bold ${
                                            isSelected ? 'text-emerald-400' : 'text-zinc-600'
                                        }`}
                                    >
                                        {isSelected ? '>' : '/'}
                                    </span>
                                    <span className="truncate">{item.label}</span>
                                </span>

                                <span className="text-[10px] tabular-nums shrink-0 flex items-center gap-1.5">
                                    {unread > 0 && (
                                        <span className="text-rose-400 font-bold" title={`${unread} unread`}>
                                            {unread} NEW
                                        </span>
                                    )}
                                    <span className={isSelected ? 'text-zinc-300' : 'text-zinc-500'}>
                                        {total}
                                    </span>
                                </span>
                            </button>
                        );
                    })}
                </div>
            </section>

            {/* 4. NOTIFICATION_PREFERENCES */}
            <section
                aria-label="Notification preferences"
                className={mode === 'sidebar' ? 'mt-auto pt-4 border-t border-zinc-800/80 space-y-2' : 'pt-3 border-t border-zinc-800/80 space-y-2'}
            >
                <h3 className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest">
                    // PREFERENCES
                </h3>
                <button
                    type="button"
                    onClick={() => navigate('/settings?tab=privacy')}
                    className="w-full px-3 py-2.5 bg-[#0c0c0e] hover:bg-zinc-900 border border-zinc-800 hover:border-zinc-600 text-[11px] font-bold text-zinc-300 hover:text-white uppercase tracking-wider transition-colors flex items-center justify-between gap-2 cursor-pointer"
                >
                    <span className="flex items-center gap-2 min-w-0 truncate">
                        <CogIcon className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                        <span className="truncate">MANAGE NOTIFICATION SETTINGS</span>
                    </span>
                    <span aria-hidden="true" className="text-zinc-500 shrink-0">→</span>
                </button>
            </section>
        </div>
    );

    if (mode === 'inline') {
        return (
            <section
                aria-label="Notification Control Center"
                className="bg-[#0c0c0e] border border-zinc-800/90 font-mono"
            >
                <button
                    type="button"
                    onClick={() => setIsExpanded((prev) => !prev)}
                    aria-expanded={isExpanded}
                    className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-[#121315] focus-visible:outline-none focus-visible:bg-[#121315] transition-colors cursor-pointer"
                >
                    <div className="min-w-0">
                        <p className="text-xs font-bold text-white uppercase tracking-wider truncate">
                            // NOTIFICATION_CONTROL_CENTER
                        </p>
                        <p className="text-[10px] text-zinc-500 uppercase tracking-widest mt-0.5 tabular-nums truncate">
                            {notifications.length} TOTAL · {unreadCount} UNREAD
                            {categoryFilter !== 'ALL' ? ` · ${categoryFilter}` : ''}
                            {hasActiveSearch ? ' · SEARCH ACTIVE' : ''}
                        </p>
                    </div>
                    <span className="text-zinc-500 shrink-0">
                        {isExpanded ? (
                            <ChevronUpIcon className="w-4 h-4" />
                        ) : (
                            <ChevronDownIcon className="w-4 h-4" />
                        )}
                    </span>
                </button>

                {isExpanded && (
                    <div className="px-4 pb-4 pt-3 border-t border-zinc-800/80">
                        {panelBody}
                    </div>
                )}
            </section>
        );
    }

    return (
        <aside
            aria-label="Notification Control Center"
            className="hidden lg:flex lg:flex-col w-80 xl:w-[340px] flex-shrink-0 border-l border-zinc-800 bg-[#09090b] h-screen sticky top-0 py-6 px-4 font-mono"
        >
            <header className="mb-4 pb-3 border-b border-zinc-800/80">
                <h2 className="text-xs font-bold text-white uppercase tracking-wider">
                    // NOTIFICATION_CONTROL_CENTER
                </h2>
            </header>

            {panelBody}
        </aside>
    );
};

export default NotificationControlCenter;
