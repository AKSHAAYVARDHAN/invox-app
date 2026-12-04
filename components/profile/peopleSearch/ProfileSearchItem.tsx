import React, { useState, useEffect } from 'react';
import { CheckBadgeIcon, ChevronRightIcon } from '../../ui/Icons';
import type { PublicMemberProfile } from '../../../services/peopleDiscoveryService';

interface ProfileSearchItemProps {
    profile: PublicMemberProfile;
    highlightQuery?: string;
    onSelect: (profile: PublicMemberProfile) => void;
}

function getInitials(displayName: string, username: string): string {
    const source = (displayName || username || 'IN').trim();
    const parts = source.split(/[\s._-]+/).filter(Boolean);
    if (parts.length >= 2) {
        return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    }
    return source.slice(0, 2).toUpperCase();
}

function renderHighlightedText(text: string, highlightQuery?: string): React.ReactNode {
    if (!highlightQuery || !text) return text;
    const cleanQuery = highlightQuery.trim().replace(/^@+/, '').toLowerCase();
    if (!cleanQuery) return text;

    const lowerText = text.toLowerCase();
    const matchIndex = lowerText.indexOf(cleanQuery);
    if (matchIndex === -1) return text;

    const before = text.slice(0, matchIndex);
    const matched = text.slice(matchIndex, matchIndex + cleanQuery.length);
    const after = text.slice(matchIndex + cleanQuery.length);

    return (
        <>
            {before}
            <mark className="bg-emerald-500/20 text-emerald-300 px-0.5">{matched}</mark>
            {after}
        </>
    );
}

const ProfileSearchItem: React.FC<ProfileSearchItemProps> = ({
    profile,
    highlightQuery,
    onSelect,
}) => {
    const [avatarFailed, setAvatarFailed] = useState(false);

    useEffect(() => {
        setAvatarFailed(false);
    }, [profile.photoURL, profile.uid]);

    const showImage = Boolean(profile.photoURL) && !avatarFailed;
    const initials = getInitials(profile.displayName, profile.username);

    return (
        <button
            type="button"
            onClick={(e) => {
                e.stopPropagation();
                onSelect(profile);
            }}
            aria-label={`Open profile for ${profile.displayName}${profile.username ? ` (@${profile.username})` : ''}`}
            className="group w-full text-left flex items-center gap-3 px-2.5 py-2.5 bg-[#0c0c0e] border border-zinc-800/90 hover:bg-[#121315] hover:border-zinc-700 focus-visible:outline-none focus-visible:border-emerald-500/70 focus-visible:bg-[#121315] transition-colors cursor-pointer"
        >
            {/* Compact rectangular avatar with clean initial fallback */}
            <div className="w-9 h-9 flex-shrink-0 bg-[#121315] border border-zinc-800 overflow-hidden flex items-center justify-center">
                {showImage ? (
                    <img
                        src={profile.photoURL}
                        alt={profile.displayName}
                        className="w-full h-full object-cover"
                        loading="lazy"
                        onError={() => setAvatarFailed(true)}
                    />
                ) : (
                    <span
                        aria-hidden="true"
                        className="font-mono text-[11px] font-bold text-zinc-300 tracking-wider select-none"
                    >
                        {initials}
                    </span>
                )}
            </div>

            {/* Identity & concise public contextual detail */}
            <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1 min-w-0">
                    <span className="font-mono text-xs font-bold text-zinc-100 group-hover:text-white truncate">
                        {renderHighlightedText(profile.displayName, highlightQuery)}
                    </span>
                    {profile.isVerified && (
                        <CheckBadgeIcon className="w-3.5 h-3.5 text-emerald-400 flex-shrink-0" />
                    )}
                </div>

                {profile.username && (
                    <p className="font-mono text-[11px] text-zinc-500 truncate leading-tight mt-0.5">
                        @{renderHighlightedText(profile.username, highlightQuery)}
                    </p>
                )}

                {profile.contextualDetail && (
                    <p className="font-mono text-[10px] text-zinc-400 truncate leading-tight mt-1">
                        {profile.contextualDetail}
                    </p>
                )}
            </div>

            {/* Subtle open-profile affordance */}
            <span
                aria-hidden="true"
                className="flex-shrink-0 text-zinc-600 group-hover:text-emerald-400 group-focus-visible:text-emerald-400 transition-colors"
            >
                <ChevronRightIcon className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
            </span>
        </button>
    );
};

export default ProfileSearchItem;
