import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as ReactRouterDOM from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import {
    PublicMemberProfile,
    buildProfileRoute,
} from '../../services/peopleDiscoveryService';
import {
    HUB_SEARCH_MIN_QUERY_LENGTH,
    HubCrewSearchResult,
    clearHubSearchCache,
    searchHubGlobal,
} from '../../services/hubSearchService';
import {
    CheckBadgeIcon,
    CloseIcon,
    MagnifyingGlassIcon,
    ShieldCheckIcon,
} from '../ui/Icons';

interface HubGlobalSearchProps {
    setHubView?: (view: string) => void;
    setHubRightSidebarView?: (view: string) => void;
    setSelectedHubConversation?: (conversation: any) => void;
}

type FlattenedSearchItem =
    | { kind: 'person'; id: string; data: PublicMemberProfile }
    | { kind: 'crew'; id: string; data: HubCrewSearchResult };

const getInitials = (name: string): string => {
    const cleaned = (name || '').trim();
    if (!cleaned) return '?';
    const parts = cleaned.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
        return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    }
    return cleaned.slice(0, 2).toUpperCase();
};

export const HubGlobalSearch: React.FC<HubGlobalSearchProps> = ({
    setHubView,
    setHubRightSidebarView,
    setSelectedHubConversation,
}) => {
    const { currentUser } = useAuth();
    const navigate = ReactRouterDOM.useNavigate();
    const location = ReactRouterDOM.useLocation();

    const [query, setQuery] = useState<string>('');
    const [isOpen, setIsOpen] = useState<boolean>(false);
    const [isLoading, setIsLoading] = useState<boolean>(false);
    const [hasCompletedSearch, setHasCompletedSearch] = useState<boolean>(false);
    const [people, setPeople] = useState<PublicMemberProfile[]>([]);
    const [crews, setCrews] = useState<HubCrewSearchResult[]>([]);
    const [errorMessage, setErrorMessage] = useState<string | null>(null);
    const [activeIndex, setActiveIndex] = useState<number>(-1);
    const [failedAvatars, setFailedAvatars] = useState<Record<string, boolean>>({});
    const [retryCounter, setRetryCounter] = useState<number>(0);

    const containerRef = useRef<HTMLDivElement | null>(null);
    const inputRef = useRef<HTMLInputElement | null>(null);
    const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
    const requestSeqRef = useRef<number>(0);

    const trimmedQuery = query.trim();
    const isQueryLongEnough = trimmedQuery.length >= HUB_SEARCH_MIN_QUERY_LENGTH;

    // Clear caches when authenticated user changes
    useEffect(() => {
        clearHubSearchCache();
    }, [currentUser?.uid]);

    // Close dropdown on route navigation
    useEffect(() => {
        setIsOpen(false);
        setActiveIndex(-1);
    }, [location.pathname, location.search]);

    // Close dropdown on outside click
    useEffect(() => {
        const handleOutsideClick = (event: MouseEvent) => {
            if (
                containerRef.current &&
                !containerRef.current.contains(event.target as Node)
            ) {
                setIsOpen(false);
                setActiveIndex(-1);
            }
        };
        document.addEventListener('mousedown', handleOutsideClick);
        return () => document.removeEventListener('mousedown', handleOutsideClick);
    }, []);

    // Debounced live search with stale-request protection
    useEffect(() => {
        const seq = ++requestSeqRef.current;

        if (!isQueryLongEnough) {
            setIsLoading(false);
            setHasCompletedSearch(false);
            setPeople([]);
            setCrews([]);
            setErrorMessage(null);
            setActiveIndex(-1);
            return;
        }

        setIsLoading(true);
        setErrorMessage(null);

        const debounceTimer = window.setTimeout(async () => {
            try {
                const res = await searchHubGlobal({
                    query: trimmedQuery,
                    currentUid: currentUser?.uid,
                    maxPeople: 6,
                    maxCrews: 6,
                });

                if (requestSeqRef.current !== seq) return;

                setPeople(res.people);
                setCrews(res.crews);
                setHasCompletedSearch(true);

                if (res.peopleError && res.crewsError) {
                    setErrorMessage('Unable to complete search right now. Please try again.');
                } else {
                    setErrorMessage(null);
                }

                const total = res.people.length + res.crews.length;
                setActiveIndex(total > 0 ? 0 : -1);
            } catch {
                if (requestSeqRef.current !== seq) return;
                setPeople([]);
                setCrews([]);
                setHasCompletedSearch(true);
                setErrorMessage('Unable to complete search right now. Please try again.');
                setActiveIndex(-1);
            } finally {
                if (requestSeqRef.current === seq) {
                    setIsLoading(false);
                }
            }
        }, 260);

        return () => {
            window.clearTimeout(debounceTimer);
        };
    }, [trimmedQuery, isQueryLongEnough, currentUser?.uid, retryCounter]);

    const flattenedItems = useMemo<FlattenedSearchItem[]>(() => {
        const list: FlattenedSearchItem[] = [];
        people.forEach((p) => list.push({ kind: 'person', id: p.uid, data: p }));
        crews.forEach((c) => list.push({ kind: 'crew', id: c.id, data: c }));
        return list;
    }, [people, crews]);

    // Scroll active keyboard option into view
    useEffect(() => {
        if (activeIndex < 0) return;
        const el = optionRefs.current[activeIndex];
        if (el) {
            el.scrollIntoView({ block: 'nearest' });
        }
    }, [activeIndex]);

    const handleClear = useCallback(() => {
        requestSeqRef.current += 1;
        setQuery('');
        setPeople([]);
        setCrews([]);
        setErrorMessage(null);
        setIsLoading(false);
        setHasCompletedSearch(false);
        setActiveIndex(-1);
        setIsOpen(false);
        inputRef.current?.focus();
    }, []);

    const handleSelectPerson = useCallback(
        (person: PublicMemberProfile) => {
            setIsOpen(false);
            setQuery('');
            setPeople([]);
            setCrews([]);
            setActiveIndex(-1);
            navigate(buildProfileRoute(person));
        },
        [navigate]
    );

    const handleSelectCrew = useCallback(
        (crew: HubCrewSearchResult) => {
            setIsOpen(false);
            setQuery('');
            setPeople([]);
            setCrews([]);
            setActiveIndex(-1);
            setSelectedHubConversation?.(null);
            setHubView?.('conversations');
            setHubRightSidebarView?.('crew');
            navigate(`/hub?view=crew&crewId=${encodeURIComponent(crew.id)}`);
        },
        [navigate, setHubRightSidebarView, setHubView, setSelectedHubConversation]
    );

    const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
        if (event.key === 'Escape') {
            event.preventDefault();
            if (isOpen) {
                setIsOpen(false);
                setActiveIndex(-1);
            } else if (query) {
                handleClear();
            }
            return;
        }

        if (!isOpen || flattenedItems.length === 0) return;

        if (event.key === 'ArrowDown') {
            event.preventDefault();
            setActiveIndex((prev) => (prev + 1) % flattenedItems.length);
        } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            setActiveIndex((prev) =>
                prev <= 0 ? flattenedItems.length - 1 : prev - 1
            );
        } else if (event.key === 'Enter') {
            const targetIndex = activeIndex >= 0 ? activeIndex : 0;
            const selected = flattenedItems[targetIndex];
            if (selected) {
                event.preventDefault();
                if (selected.kind === 'person') {
                    handleSelectPerson(selected.data);
                } else {
                    handleSelectCrew(selected.data);
                }
            }
        }
    };

    const showDropdown = isOpen && trimmedQuery.length > 0;
    const totalResults = people.length + crews.length;
    const showEmptyState =
        isQueryLongEnough &&
        !isLoading &&
        hasCompletedSearch &&
        !errorMessage &&
        totalResults === 0;

    return (
        <div ref={containerRef} className="relative px-4 flex-shrink-0">
            <div className="relative">
                <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-500" />
                <input
                    ref={inputRef}
                    type="text"
                    value={query}
                    onChange={(e) => {
                        setQuery(e.target.value);
                        setIsOpen(true);
                    }}
                    onFocus={() => {
                        if (trimmedQuery.length > 0) {
                            setIsOpen(true);
                        }
                    }}
                    onKeyDown={handleKeyDown}
                    placeholder="SEARCH_HUB..."
                    aria-label="Search Hub for people and crews"
                    role="combobox"
                    aria-expanded={showDropdown}
                    aria-controls="hub-global-search-results"
                    aria-autocomplete="list"
                    autoComplete="off"
                    spellCheck={false}
                    className="w-full bg-[#0c0c0e] border border-zinc-800 p-2.5 pl-9 pr-8 font-mono text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-zinc-600 transition-colors"
                />

                {/* Right control: loading spinner or clear button */}
                <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center">
                    {isLoading ? (
                        <span
                            className="w-3.5 h-3.5 border border-zinc-600 border-t-zinc-200 rounded-full animate-spin block"
                            aria-label="Searching"
                        />
                    ) : query.length > 0 ? (
                        <button
                            type="button"
                            onClick={handleClear}
                            aria-label="Clear Hub search"
                            className="p-0.5 text-zinc-500 hover:text-white transition-colors cursor-pointer"
                        >
                            <CloseIcon className="w-3.5 h-3.5" />
                        </button>
                    ) : null}
                </div>
            </div>

            {showDropdown && (
                <div
                    id="hub-global-search-results"
                    role="listbox"
                    className="absolute left-4 right-4 top-full mt-1.5 z-40 bg-[#0c0c0e] border border-zinc-800 shadow-2xl max-h-[calc(100vh-115px)] overflow-y-auto no-scrollbar font-mono"
                >
                    {!isQueryLongEnough ? (
                        <div className="px-3 py-3 text-[11px] text-zinc-500 uppercase tracking-wider">
                            Type at least {HUB_SEARCH_MIN_QUERY_LENGTH} characters to search
                        </div>
                    ) : isLoading && totalResults === 0 ? (
                        <div className="px-3 py-4 flex items-center gap-2.5 text-[11px] text-zinc-400">
                            <span className="w-3 h-3 border border-zinc-600 border-t-white rounded-full animate-spin flex-shrink-0" />
                            <span className="uppercase tracking-wider">Searching Hub...</span>
                        </div>
                    ) : errorMessage && totalResults === 0 ? (
                        <div className="px-3 py-4 space-y-2">
                            <p className="text-[11px] text-zinc-400 leading-relaxed">
                                {errorMessage}
                            </p>
                            <button
                                type="button"
                                onClick={() => setRetryCounter((c) => c + 1)}
                                className="px-2.5 py-1 border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 text-[10px] font-bold uppercase tracking-wider text-zinc-200 transition-colors cursor-pointer"
                            >
                                Retry
                            </button>
                        </div>
                    ) : showEmptyState ? (
                        <div className="px-3 py-5 text-center space-y-1">
                            <div className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest">
                                // NO RESULTS FOUND
                            </div>
                            <p className="text-[11px] text-zinc-500 leading-relaxed">
                                No matching people or crews for &ldquo;{trimmedQuery}&rdquo;.
                            </p>
                        </div>
                    ) : (
                        <div className="divide-y divide-zinc-800/80">
                            {/* PEOPLE SECTION */}
                            {people.length > 0 && (
                                <div className="py-1.5">
                                    <div className="px-3 py-1.5 flex items-center justify-between">
                                        <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest">
                                            PEOPLE
                                        </span>
                                        <span className="text-[10px] text-zinc-600 tabular-nums">
                                            {people.length}
                                        </span>
                                    </div>
                                    <div className="px-1.5 space-y-0.5">
                                        {people.map((person, idx) => {
                                            const flatIdx = idx;
                                            const isSelected = activeIndex === flatIdx;
                                            const avatarKey = `person:${person.uid}`;
                                            const showPhoto =
                                                Boolean(person.photoURL) && !failedAvatars[avatarKey];

                                            return (
                                                <button
                                                    key={person.uid}
                                                    ref={(el) => {
                                                        optionRefs.current[flatIdx] = el;
                                                    }}
                                                    type="button"
                                                    role="option"
                                                    aria-selected={isSelected}
                                                    onMouseEnter={() => setActiveIndex(flatIdx)}
                                                    onClick={() => handleSelectPerson(person)}
                                                    className={`w-full text-left px-2 py-2 flex items-center gap-2.5 border transition-colors cursor-pointer ${
                                                        isSelected
                                                            ? 'bg-zinc-900 border-zinc-700'
                                                            : 'bg-transparent border-transparent hover:bg-zinc-900/70'
                                                    }`}
                                                >
                                                    <div className="w-8 h-8 flex-shrink-0 border border-zinc-800 bg-zinc-950 flex items-center justify-center overflow-hidden">
                                                        {showPhoto ? (
                                                            <img
                                                                src={person.photoURL!}
                                                                alt={person.displayName}
                                                                onError={() =>
                                                                    setFailedAvatars((prev) => ({
                                                                        ...prev,
                                                                        [avatarKey]: true,
                                                                    }))
                                                                }
                                                                className="w-full h-full object-cover"
                                                            />
                                                        ) : (
                                                            <span className="text-[10px] font-bold text-zinc-400">
                                                                {getInitials(person.displayName)}
                                                            </span>
                                                        )}
                                                    </div>
                                                    <div className="min-w-0 flex-1">
                                                        <div className="flex items-center gap-1.5 min-w-0">
                                                            <span className="text-xs font-bold text-white truncate">
                                                                {person.displayName}
                                                            </span>
                                                            {person.isVerified && (
                                                                <CheckBadgeIcon
                                                                    className="w-3.5 h-3.5 text-blue-500 flex-shrink-0"
                                                                    checkClassName="text-white"
                                                                />
                                                            )}
                                                        </div>
                                                        <div className="text-[10px] text-zinc-500 truncate">
                                                            {person.username
                                                                ? `@${person.username}`
                                                                : 'INVOX Member'}
                                                        </div>
                                                    </div>
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>
                            )}

                            {/* CREWS SECTION */}
                            {crews.length > 0 && (
                                <div className="py-1.5">
                                    <div className="px-3 py-1.5 flex items-center justify-between">
                                        <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest">
                                            CREWS
                                        </span>
                                        <span className="text-[10px] text-zinc-600 tabular-nums">
                                            {crews.length}
                                        </span>
                                    </div>
                                    <div className="px-1.5 space-y-0.5">
                                        {crews.map((crew, idx) => {
                                            const flatIdx = people.length + idx;
                                            const isSelected = activeIndex === flatIdx;
                                            const avatarKey = `crew:${crew.id}`;
                                            const showAvatar =
                                                Boolean(crew.avatarUrl) && !failedAvatars[avatarKey];

                                            return (
                                                <button
                                                    key={crew.id}
                                                    ref={(el) => {
                                                        optionRefs.current[flatIdx] = el;
                                                    }}
                                                    type="button"
                                                    role="option"
                                                    aria-selected={isSelected}
                                                    onMouseEnter={() => setActiveIndex(flatIdx)}
                                                    onClick={() => handleSelectCrew(crew)}
                                                    className={`w-full text-left px-2 py-2 flex items-center gap-2.5 border transition-colors cursor-pointer ${
                                                        isSelected
                                                            ? 'bg-zinc-900 border-zinc-700'
                                                            : 'bg-transparent border-transparent hover:bg-zinc-900/70'
                                                    }`}
                                                >
                                                    <div className="w-8 h-8 flex-shrink-0 border border-zinc-800 bg-zinc-950 flex items-center justify-center overflow-hidden text-zinc-400">
                                                        {showAvatar ? (
                                                            <img
                                                                src={crew.avatarUrl!}
                                                                alt={crew.name}
                                                                onError={() =>
                                                                    setFailedAvatars((prev) => ({
                                                                        ...prev,
                                                                        [avatarKey]: true,
                                                                    }))
                                                                }
                                                                className="w-full h-full object-cover"
                                                            />
                                                        ) : (
                                                            <ShieldCheckIcon className="w-4 h-4 text-zinc-400" />
                                                        )}
                                                    </div>
                                                    <div className="min-w-0 flex-1">
                                                        <div className="flex items-center justify-between gap-2 min-w-0">
                                                            <span className="text-xs font-bold text-white truncate">
                                                                {crew.name}
                                                            </span>
                                                            <span className="text-[10px] text-zinc-500 flex-shrink-0 tabular-nums">
                                                                {crew.memberCount}{' '}
                                                                {crew.memberCount === 1
                                                                    ? 'member'
                                                                    : 'members'}
                                                            </span>
                                                        </div>
                                                        {crew.description && (
                                                            <div className="text-[10px] text-zinc-500 truncate mt-0.5">
                                                                {crew.description}
                                                            </div>
                                                        )}
                                                    </div>
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>
                            )}

                            {/* Subtle refresh footer while updating existing results */}
                            {isLoading && totalResults > 0 && (
                                <div className="px-3 py-1.5 flex items-center gap-2 text-[10px] text-zinc-500">
                                    <span className="w-2.5 h-2.5 border border-zinc-600 border-t-zinc-300 rounded-full animate-spin" />
                                    <span className="uppercase tracking-wider">Updating...</span>
                                </div>
                            )}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
};
