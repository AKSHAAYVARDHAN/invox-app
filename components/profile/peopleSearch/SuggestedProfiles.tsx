import React from 'react';
import { RegenerateIcon } from '../../ui/Icons';
import type { PublicMemberProfile } from '../../../services/peopleDiscoveryService';
import ProfileSearchItem from './ProfileSearchItem';

interface SuggestedProfilesProps {
    profiles: PublicMemberProfile[];
    isLoading: boolean;
    error: string | null;
    onRetry: () => void;
    onRefresh: () => void;
    onSelectProfile: (profile: PublicMemberProfile) => void;
}

const SuggestedProfiles: React.FC<SuggestedProfilesProps> = ({
    profiles,
    isLoading,
    error,
    onRetry,
    onRefresh,
    onSelectProfile,
}) => {
    return (
        <section aria-label="Suggested profiles" className="flex flex-col min-h-0">
            <div className="flex items-center justify-between mb-2.5">
                <h3 className="font-mono text-[10px] font-bold text-zinc-500 uppercase tracking-widest">
                    // SUGGESTED_FOR_YOU
                </h3>

                {!isLoading && !error && profiles.length > 0 && (
                    <button
                        type="button"
                        onClick={onRefresh}
                        aria-label="Refresh suggested profiles"
                        title="Refresh suggestions"
                        className="inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-wider text-zinc-500 hover:text-zinc-200 focus-visible:outline-none focus-visible:text-emerald-400 transition-colors cursor-pointer"
                    >
                        <RegenerateIcon className="w-3 h-3" />
                        <span>ROTATE</span>
                    </button>
                )}
            </div>

            {isLoading ? (
                <div className="space-y-2" aria-busy="true" aria-label="Loading suggested profiles">
                    {[0, 1, 2, 3].map((idx) => (
                        <div
                            key={idx}
                            className="flex items-center gap-3 px-2.5 py-2.5 bg-[#0c0c0e] border border-zinc-800/80 animate-pulse"
                        >
                            <div className="w-9 h-9 bg-zinc-800/80 flex-shrink-0" />
                            <div className="flex-1 min-w-0 space-y-1.5">
                                <div className="h-3 bg-zinc-800 w-3/5" />
                                <div className="h-2.5 bg-zinc-800/70 w-2/5" />
                                <div className="h-2 bg-zinc-900 w-4/5" />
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
                    <button
                        type="button"
                        onClick={onRetry}
                        className="px-3 py-1.5 bg-[#121315] hover:bg-zinc-900 border border-zinc-700 hover:border-zinc-500 font-mono text-[10px] font-bold text-zinc-200 uppercase tracking-wider transition-colors cursor-pointer"
                    >
                        RETRY
                    </button>
                </div>
            ) : profiles.length === 0 ? (
                <div className="bg-[#0c0c0e] border border-zinc-800/80 p-4 text-left space-y-1">
                    <p className="font-mono text-[11px] font-bold text-zinc-400 uppercase tracking-wider">
                        NO_SUGGESTIONS_YET
                    </p>
                    <p className="font-mono text-[11px] text-zinc-500 leading-relaxed">
                        Search above by name or @username to find members across INVOX.
                    </p>
                </div>
            ) : (
                <div className="space-y-2">
                    {profiles.map((profile) => (
                        <ProfileSearchItem
                            key={profile.uid}
                            profile={profile}
                            onSelect={onSelectProfile}
                        />
                    ))}
                </div>
            )}
        </section>
    );
};

export default SuggestedProfiles;
