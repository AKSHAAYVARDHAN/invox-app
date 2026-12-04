import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../../contexts/AuthContext';
import { ChevronDownIcon, ChevronUpIcon, UsersIcon } from '../../ui/Icons';
import {
    buildProfileRoute,
    clearPeopleDiscoveryCache,
    fetchSuggestedProfiles,
    normalizeSearchQuery,
    searchPublicProfiles,
    type PublicMemberProfile,
} from '../../../services/peopleDiscoveryService';
import PeopleSearchInput from './PeopleSearchInput';
import SuggestedProfiles from './SuggestedProfiles';
import PeopleSearchResults from './PeopleSearchResults';

interface PeopleSearchPanelProps {
    mode?: 'sidebar' | 'inline';
}

const SEARCH_DEBOUNCE_MS = 280;
const MAX_SUGGESTED_PROFILES = 5;
const MAX_SEARCH_RESULTS = 8;

const PeopleSearchPanel: React.FC<PeopleSearchPanelProps> = ({ mode = 'sidebar' }) => {
    const { currentUser, userProfile } = useAuth();
    const navigate = useNavigate();

    const currentUid = currentUser?.uid ?? null;

    const [rawQuery, setRawQuery] = useState('');
    const [debouncedQuery, setDebouncedQuery] = useState('');
    const [isExpanded, setIsExpanded] = useState(false);

    // Search state
    const [searchResults, setSearchResults] = useState<PublicMemberProfile[]>([]);
    const [isSearching, setIsSearching] = useState(false);
    const [searchError, setSearchError] = useState<string | null>(null);
    const [searchRetryNonce, setSearchRetryNonce] = useState(0);

    // Suggested profiles state
    const [suggestedProfiles, setSuggestedProfiles] = useState<PublicMemberProfile[]>([]);
    const [isLoadingSuggestions, setIsLoadingSuggestions] = useState(true);
    const [suggestionsError, setSuggestionsError] = useState<string | null>(null);
    const [rotationSeed, setRotationSeed] = useState<number>(() => Math.floor(Date.now() / 60000));
    const [suggestionsRetryNonce, setSuggestionsRetryNonce] = useState(0);

    // Refs for stale-response cancellation, latest profile affinity & auth session isolation
    const searchRequestIdRef = useRef(0);
    const suggestionsRequestIdRef = useRef(0);
    const previousUidRef = useRef<string | null>(currentUid);
    const isMountedRef = useRef(true);
    const userProfileRef = useRef(userProfile);
    const forceRefreshNextRef = useRef(false);

    userProfileRef.current = userProfile;

    useEffect(() => {
        isMountedRef.current = true;
        return () => {
            isMountedRef.current = false;
        };
    }, []);

    // Clear session cache and reset panel state whenever the authenticated user changes
    useEffect(() => {
        if (previousUidRef.current !== currentUid) {
            previousUidRef.current = currentUid;
            clearPeopleDiscoveryCache();
            searchRequestIdRef.current += 1;
            suggestionsRequestIdRef.current += 1;
            setRawQuery('');
            setDebouncedQuery('');
            setSearchResults([]);
            setSearchError(null);
            setIsSearching(false);
            setSuggestedProfiles([]);
            setSuggestionsError(null);
            setIsLoadingSuggestions(true);
            setRotationSeed(Math.floor(Date.now() / 60000));
        }
    }, [currentUid]);

    const normalizedRawQuery = useMemo(() => normalizeSearchQuery(rawQuery), [rawQuery]);
    const normalizedDebouncedQuery = useMemo(
        () => normalizeSearchQuery(debouncedQuery),
        [debouncedQuery],
    );
    const isSearchActive = normalizedRawQuery.length > 0;

    // Debounce search input; clear immediately when query becomes empty
    useEffect(() => {
        if (!normalizedRawQuery) {
            searchRequestIdRef.current += 1;
            setDebouncedQuery('');
            setSearchResults([]);
            setSearchError(null);
            setIsSearching(false);
            return;
        }

        setIsSearching(true);
        const timer = window.setTimeout(() => {
            setDebouncedQuery(rawQuery);
        }, SEARCH_DEBOUNCE_MS);

        return () => window.clearTimeout(timer);
    }, [rawQuery, normalizedRawQuery]);

    // Execute bounded search with stale-response cancellation
    useEffect(() => {
        if (!normalizedDebouncedQuery) return;

        const requestId = ++searchRequestIdRef.current;
        setIsSearching(true);
        setSearchError(null);

        searchPublicProfiles({
            query: debouncedQuery,
            excludeUid: currentUid,
            maxResults: MAX_SEARCH_RESULTS,
        })
            .then((matches) => {
                if (!isMountedRef.current || requestId !== searchRequestIdRef.current) return;
                setSearchResults(matches);
                setSearchError(null);
                setIsSearching(false);
            })
            .catch(() => {
                if (!isMountedRef.current || requestId !== searchRequestIdRef.current) return;
                setSearchResults([]);
                setSearchError('Could not complete profile search. Please try again.');
                setIsSearching(false);
            });
    }, [debouncedQuery, normalizedDebouncedQuery, currentUid, searchRetryNonce]);

    // Stable serialized affinity fingerprint so suggestions reload only when relevant profile attributes change
    const affinityFingerprint = useMemo(() => {
        const rawAny = (userProfile ?? {}) as Record<string, unknown>;
        return JSON.stringify({
            skills: userProfile?.skills ?? [],
            interests: userProfile?.interests ?? [],
            headline: userProfile?.headline ?? '',
            location: userProfile?.location ?? '',
            department: rawAny.department ?? '',
            college: rawAny.college ?? rawAny.institution ?? '',
        });
    }, [userProfile]);

    // Fetch suggested profiles (in inline mode, fetch lazily once expanded to avoid redundant mobile reads)
    const shouldFetchSuggestions = mode === 'sidebar' || isExpanded;

    useEffect(() => {
        if (!shouldFetchSuggestions) return;

        const requestId = ++suggestionsRequestIdRef.current;
        const shouldForceRefresh = forceRefreshNextRef.current;
        forceRefreshNextRef.current = false;

        setIsLoadingSuggestions(true);
        setSuggestionsError(null);

        fetchSuggestedProfiles({
            currentUserProfile: userProfileRef.current,
            excludeUid: currentUid,
            maxResults: MAX_SUGGESTED_PROFILES,
            rotationSeed,
            forceRefresh: shouldForceRefresh,
        })
            .then((profiles) => {
                if (!isMountedRef.current || requestId !== suggestionsRequestIdRef.current) return;
                setSuggestedProfiles(profiles);
                setSuggestionsError(null);
                setIsLoadingSuggestions(false);
            })
            .catch(() => {
                if (!isMountedRef.current || requestId !== suggestionsRequestIdRef.current) return;
                setSuggestedProfiles([]);
                setSuggestionsError('Could not load member suggestions right now.');
                setIsLoadingSuggestions(false);
            });
    }, [
        shouldFetchSuggestions,
        currentUid,
        affinityFingerprint,
        rotationSeed,
        suggestionsRetryNonce,
    ]);

    const handleClearSearch = useCallback(() => {
        searchRequestIdRef.current += 1;
        setRawQuery('');
        setDebouncedQuery('');
        setSearchResults([]);
        setSearchError(null);
        setIsSearching(false);
    }, []);

    const handleRetrySearch = useCallback(() => {
        setSearchRetryNonce((n) => n + 1);
    }, []);

    const handleRetrySuggestions = useCallback(() => {
        forceRefreshNextRef.current = true;
        setSuggestionsRetryNonce((n) => n + 1);
    }, []);

    const handleRotateSuggestions = useCallback(() => {
        setRotationSeed((seed) => seed + 1);
    }, []);

    const handleSelectProfile = useCallback(
        (profile: PublicMemberProfile) => {
            if (!profile?.uid) return;
            const targetRoute = buildProfileRoute(profile);
            if (mode === 'inline') {
                setIsExpanded(false);
            }
            navigate(targetRoute);
        },
        [mode, navigate],
    );

    const panelBody = (
        <>
            <PeopleSearchInput
                value={rawQuery}
                onChange={setRawQuery}
                onClear={handleClearSearch}
                isLoading={isSearchActive && isSearching}
                inputId={mode === 'sidebar' ? 'invox-people-search-sidebar' : 'invox-people-search-inline'}
            />

            <div className="border-t border-zinc-800/80 my-4" />

            <div className="flex-1 min-h-0 flex flex-col">
                {isSearchActive ? (
                    <PeopleSearchResults
                        query={normalizedRawQuery}
                        results={searchResults}
                        isSearching={isSearching}
                        error={searchError}
                        onRetry={handleRetrySearch}
                        onClear={handleClearSearch}
                        onSelectProfile={handleSelectProfile}
                        scrollHeightClass={
                            mode === 'sidebar' ? 'max-h-[calc(100vh-275px)]' : 'max-h-80'
                        }
                    />
                ) : (
                    <SuggestedProfiles
                        profiles={suggestedProfiles}
                        isLoading={isLoadingSuggestions}
                        error={suggestionsError}
                        onRetry={handleRetrySuggestions}
                        onRefresh={handleRotateSuggestions}
                        onSelectProfile={handleSelectProfile}
                    />
                )}
            </div>
        </>
    );

    if (mode === 'inline') {
        return (
            <section
                aria-label="People Search"
                className="bg-[#0c0c0e] border border-zinc-800/90 font-mono"
            >
                <button
                    type="button"
                    onClick={() => setIsExpanded((prev) => !prev)}
                    aria-expanded={isExpanded}
                    className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-[#121315] focus-visible:outline-none focus-visible:bg-[#121315] transition-colors cursor-pointer"
                >
                    <div className="flex items-center gap-2.5 min-w-0">
                        <UsersIcon className="w-4 h-4 text-zinc-400 flex-shrink-0" />
                        <div className="min-w-0">
                            <p className="text-xs font-bold text-white uppercase tracking-wider">
                                // PEOPLE_SEARCH
                            </p>
                            <p className="text-[10px] text-zinc-500 uppercase tracking-widest truncate mt-0.5">
                                DISCOVER PEOPLE ACROSS INVOX
                            </p>
                        </div>
                    </div>

                    <span className="text-zinc-500 flex-shrink-0">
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
            aria-label="People Search"
            className="hidden lg:flex lg:flex-col w-80 xl:w-[340px] flex-shrink-0 border-l border-zinc-800 bg-[#09090b] h-screen sticky top-0 py-6 px-4 font-mono"
        >
            {/* Panel Header */}
            <header className="mb-4">
                <div className="flex items-center justify-between gap-2">
                    <h2 className="text-xs font-bold text-white uppercase tracking-wider">
                        // PEOPLE_SEARCH
                    </h2>
                    <UsersIcon className="w-3.5 h-3.5 text-zinc-500 flex-shrink-0" />
                </div>
                <p className="text-[10px] text-zinc-500 uppercase tracking-widest mt-1">
                    DISCOVER PEOPLE ACROSS INVOX
                </p>
            </header>

            {panelBody}
        </aside>
    );
};

export default PeopleSearchPanel;
