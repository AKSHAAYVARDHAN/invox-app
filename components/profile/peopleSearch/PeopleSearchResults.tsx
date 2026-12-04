import React from 'react';
import type { PublicMemberProfile } from '../../../services/peopleDiscoveryService';
import ProfileSearchItem from './ProfileSearchItem';

interface PeopleSearchResultsProps {
    query: string;
    results: PublicMemberProfile[];
    isSearching: boolean;
    error: string | null;
    onRetry: () => void;
    onClear: () => void;
    onSelectProfile: (profile: PublicMemberProfile) => void;
    scrollHeightClass?: string;
}

const PeopleSearchResults: React.FC<PeopleSearchResultsProps> = ({
    query,
    results,
    isSearching,
    error,
    onRetry,
    onClear,
    onSelectProfile,
    scrollHeightClass = 'max-h-[calc(100vh-275px)]',
}) => {
    const countLabel = isSearching
        ? 'SEARCHING_PROFILES...'
        : error
            ? '// SEARCH_ERROR'
            : `${results.length} ${results.length === 1 ? 'MATCH' : 'MATCHES'}`;

    return (
        <section aria-label="Search results" className="flex flex-col min-h-0 flex-1">
            <div className="flex items-center justify-between mb-2.5">
                <span className="font-mono text-[10px] font-bold text-zinc-500 uppercase tracking-widest">
                    {countLabel}
                </span>

                <button
                    type="button"
                    onClick={onClear}
                    className="font-mono text-[10px] uppercase tracking-wider text-zinc-500 hover:text-zinc-200 focus-visible:outline-none focus-visible:text-emerald-400 transition-colors cursor-pointer"
                >
                    CLEAR
                </button>
            </div>

            {isSearching ? (
                <div className="space-y-2" aria-live="polite" aria-busy="true">
                    <div className="bg-[#0c0c0e] border border-zinc-800/90 px-3 py-2.5 flex items-center gap-2.5">
                        <span className="w-3 h-3 border border-zinc-600 border-t-emerald-400 animate-spin inline-block flex-shrink-0" />
                        <span className="font-mono text-[11px] text-zinc-400 uppercase tracking-wider">
                            SEARCHING_PROFILES...
                        </span>
                    </div>
                    {[0, 1, 2].map((idx) => (
                        <div
                            key={idx}
                            className="flex items-center gap-3 px-2.5 py-2.5 bg-[#0c0c0e] border border-zinc-800/60 animate-pulse"
                        >
                            <div className="w-9 h-9 bg-zinc-800/80 flex-shrink-0" />
                            <div className="flex-1 min-w-0 space-y-1.5">
                                <div className="h-3 bg-zinc-800 w-1/2" />
                                <div className="h-2.5 bg-zinc-800/70 w-1/3" />
                            </div>
                        </div>
                    ))}
                </div>
            ) : error ? (
                <div
                    role="alert"
                    className="bg-[#0c0c0e] border border-red-900/60 p-3.5 text-left space-y-2.5"
                >
                    <p className="font-mono text-[11px] font-bold text-red-400 uppercase tracking-wider">
                        UNABLE_TO_LOAD_PROFILES
                    </p>
                    <p className="font-mono text-[11px] text-zinc-500 leading-relaxed">
                        {error}
                    </p>
                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            onClick={onRetry}
                            className="px-3 py-1.5 bg-[#121315] hover:bg-zinc-900 border border-zinc-700 hover:border-zinc-500 font-mono text-[10px] font-bold text-zinc-200 uppercase tracking-wider transition-colors cursor-pointer"
                        >
                            RETRY
                        </button>
                        <button
                            type="button"
                            onClick={onClear}
                            className="px-3 py-1.5 bg-transparent hover:bg-zinc-900 border border-zinc-800 font-mono text-[10px] uppercase tracking-wider text-zinc-400 hover:text-zinc-200 transition-colors cursor-pointer"
                        >
                            CLEAR
                        </button>
                    </div>
                </div>
            ) : results.length === 0 ? (
                <div
                    aria-live="polite"
                    className="bg-[#0c0c0e] border border-zinc-800/90 p-4 text-left space-y-2"
                >
                    <p className="font-mono text-[11px] font-bold text-zinc-200 uppercase tracking-wider">
                        NO_MATCHING_PROFILES_FOUND
                    </p>
                    <p className="font-mono text-[11px] text-zinc-500 leading-relaxed">
                        Try another name or username.
                    </p>
                    <button
                        type="button"
                        onClick={onClear}
                        className="mt-1 px-3 py-1.5 bg-[#121315] hover:bg-zinc-900 border border-zinc-700 hover:border-zinc-500 font-mono text-[10px] font-bold text-zinc-300 uppercase tracking-wider transition-colors cursor-pointer"
                    >
                        CLEAR_SEARCH
                    </button>
                </div>
            ) : (
                <div
                    className={`${scrollHeightClass} overflow-y-auto space-y-2 pr-0.5`}
                    aria-live="polite"
                >
                    {results.map((profile) => (
                        <ProfileSearchItem
                            key={profile.uid}
                            profile={profile}
                            highlightQuery={query}
                            onSelect={onSelectProfile}
                        />
                    ))}
                </div>
            )}
        </section>
    );
};

export default PeopleSearchResults;
