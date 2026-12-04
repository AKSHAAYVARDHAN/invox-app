import {
    collection,
    getDocs,
    limit,
    query,
    where,
} from 'firebase/firestore';
import { db } from '../firebase';
import { COLLECTIONS } from './firestoreService';
import { normalizeUsername } from './usernameService';
import type { InvoxUser } from '../types';

/**
 * Strictly public projection of an INVOX member profile for People Search & Discovery.
 * Never includes private account fields (email, role, internal counters, tokens, etc.).
 */
export interface PublicMemberProfile {
    uid: string;
    username: string;
    displayName: string;
    photoURL: string;
    headline: string;
    skills: string[];
    interests: string[];
    location: string;
    department: string;
    college: string;
    isVerified: boolean;
    contextualDetail: string;
}

export interface SearchPublicProfilesParams {
    query: string;
    excludeUid?: string | null;
    maxResults?: number;
}

export interface FetchSuggestedProfilesParams {
    currentUserProfile?: Partial<InvoxUser> | null;
    excludeUid?: string | null;
    maxResults?: number;
    rotationSeed?: number;
    forceRefresh?: boolean;
}

const DIRECTORY_SAMPLE_LIMIT = 40;
const PREFIX_QUERY_LIMIT = 12;
const CACHE_TTL_MS = 2 * 60 * 1000;

const BLOCKED_ACCOUNT_STATUSES = new Set([
    'disabled',
    'deleted',
    'suspended',
    'banned',
    'inactive',
    'deactivated',
    'archived',
]);

const HEADLINE_STOP_WORDS = new Set([
    'and',
    'the',
    'for',
    'with',
    'from',
    'that',
    'this',
    'into',
    'building',
    'working',
    'passionate',
    'about',
    'member',
    'invox',
]);

interface DirectoryCache {
    ownerUid: string | null;
    fetchedAt: number;
    profiles: PublicMemberProfile[];
}

let directoryCache: DirectoryCache | null = null;

/**
 * Clear session-scoped directory cache (e.g., on auth state change or explicit refresh).
 */
export function clearPeopleDiscoveryCache(): void {
    directoryCache = null;
}

/**
 * Normalize a user-entered search string:
 * - trims outer whitespace
 * - strips leading `@` handle prefix(es)
 * - collapses repeated internal spaces
 * - lowercases for case-insensitive matching
 */
export function normalizeSearchQuery(rawQuery: string): string {
    if (typeof rawQuery !== 'string') return '';
    return rawQuery
        .trim()
        .replace(/^@+/, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
}

/**
 * Build the existing INVOX public profile route using the selected user's canonical UID.
 * Falls back to username only if UID is unavailable.
 */
export function buildProfileRoute(profile: Pick<PublicMemberProfile, 'uid' | 'username'>): string {
    const uid = (profile.uid || '').trim();
    if (uid) {
        return `/profile/${encodeURIComponent(uid)}`;
    }
    const fallbackUsername = (profile.username || '').trim();
    return fallbackUsername ? `/profile/${encodeURIComponent(fallbackUsername)}` : '/profile';
}

/**
 * Determine whether the current profile route parameter refers to the signed-in user.
 * Scopes resolvedTarget strictly to the active route param so navigating from `/profile`
 * to `/profile/:otherUid` never deadlocks on a stale `resolvedUid`.
 */
export function resolveProfileOwnership(params: {
    userId?: string;
    currentUid?: string | null;
    currentUsername?: string | null;
    resolvedTarget?: { forParam: string; uid: string } | null;
}): boolean {
    const { userId, currentUid, currentUsername, resolvedTarget } = params;
    if (!userId) return true;
    if (!currentUid) return false;

    if (userId === currentUid) return true;
    if (currentUsername && normalizeUsername(currentUsername) === normalizeUsername(userId)) {
        return true;
    }
    if (resolvedTarget && resolvedTarget.forParam === userId && resolvedTarget.uid === currentUid) {
        return true;
    }
    return false;
}

function sanitizeString(value: unknown, maxLen = 120): string {
    if (typeof value !== 'string') return '';
    return value.trim().replace(/\s+/g, ' ').slice(0, maxLen);
}

function sanitizeStringList(value: unknown, maxItems = 12, maxLen = 40): string[] {
    if (!Array.isArray(value)) return [];
    const seen = new Set<string>();
    const result: string[] = [];
    for (const item of value) {
        if (typeof item !== 'string') continue;
        const cleaned = item.trim().replace(/\s+/g, ' ').slice(0, maxLen);
        if (!cleaned) continue;
        const key = cleaned.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        result.push(cleaned);
        if (result.length >= maxItems) break;
    }
    return result;
}

function sanitizeAvatarUrl(value: unknown): string {
    if (typeof value !== 'string') return '';
    const trimmed = value.trim();
    if (!trimmed) return '';
    if (
        trimmed.startsWith('https://') ||
        trimmed.startsWith('http://') ||
        trimmed.startsWith('data:image/')
    ) {
        return trimmed;
    }
    return '';
}

function normalizeHandle(value: unknown): string {
    if (typeof value !== 'string') return '';
    return value.trim().replace(/^@+/, '').toLowerCase();
}

function isDiscoverableAccount(rawData: Record<string, unknown>): boolean {
    if (
        rawData.disabled === true ||
        rawData.isDisabled === true ||
        rawData.deleted === true ||
        rawData.isDeleted === true ||
        rawData.suspended === true ||
        rawData.isSuspended === true ||
        rawData.banned === true ||
        rawData.isPrivate === true ||
        rawData.private === true ||
        rawData.discoverable === false ||
        rawData.isDiscoverable === false ||
        rawData.searchable === false
    ) {
        return false;
    }

    const status = sanitizeString(rawData.status, 32).toLowerCase();
    const accountStatus = sanitizeString(rawData.accountStatus, 32).toLowerCase();
    if (BLOCKED_ACCOUNT_STATUSES.has(status) || BLOCKED_ACCOUNT_STATUSES.has(accountStatus)) {
        return false;
    }

    const visibility = sanitizeString(rawData.visibility, 32).toLowerCase();
    if (visibility === 'private' || visibility === 'hidden') {
        return false;
    }

    return true;
}

export function isDiscoverableProfileData(rawData: Record<string, unknown> | null | undefined): boolean {
    if (!rawData || typeof rawData !== 'object') return false;
    return isDiscoverableAccount(rawData);
}

/**
 * Sanitize a fetched Firestore user record for public profile viewing.
 * Strips private account fields (email, emailVerified, role, private saved counts)
 * while preserving public fields supported by the Profile page.
 */
export function sanitizePublicProfileData(
    uid: string,
    rawData: Record<string, unknown> | null | undefined,
): (InvoxUser & { department?: string; college?: string; isVerified?: boolean }) | null {
    if (!rawData || typeof rawData !== 'object') return null;
    if (!isDiscoverableAccount(rawData)) return null;

    const resolvedUid = sanitizeString(rawData.uid, 128) || sanitizeString(uid, 128);
    if (!resolvedUid) return null;

    const rawLinks = Array.isArray(rawData.links)
        ? rawData.links
            .filter(
                (item): item is { label?: unknown; url?: unknown } =>
                    Boolean(item) && typeof item === 'object',
            )
            .map((item) => ({
                label: sanitizeString(item.label, 48),
                url: sanitizeString(item.url, 240),
            }))
            .filter((item) => item.label && item.url)
            .slice(0, 8)
        : [];

    const rawRep =
        rawData.reputation && typeof rawData.reputation === 'object'
            ? (rawData.reputation as Record<string, unknown>)
            : {};

    const department = sanitizeString(rawData.department, 64);
    const college = sanitizeString(rawData.college ?? rawData.institution ?? rawData.university, 80);

    return {
        uid: resolvedUid,
        email: null,
        emailVerified: false,
        role: 'user',
        displayName: sanitizeString(rawData.displayName, 80) || normalizeHandle(rawData.username) || 'Invox Member',
        username: normalizeHandle(rawData.username),
        photoURL: sanitizeAvatarUrl(rawData.photoURL) || null,
        coverPhotoURL: sanitizeAvatarUrl(rawData.coverPhotoURL) || null,
        headline: sanitizeString(rawData.headline, 140),
        bio: typeof rawData.bio === 'string' ? rawData.bio.trim().slice(0, 1000) : '',
        skills: sanitizeStringList(rawData.skills, 24, 40),
        interests: sanitizeStringList(rawData.interests, 24, 40),
        links: rawLinks,
        location: sanitizeString(rawData.location, 64),
        website: sanitizeString(rawData.website, 240),
        portfolioURL: sanitizeString(rawData.portfolioURL, 240),
        followerCount: typeof rawData.followerCount === 'number' ? rawData.followerCount : 0,
        followingCount: typeof rawData.followingCount === 'number' ? rawData.followingCount : 0,
        connectionCount: typeof rawData.connectionCount === 'number' ? rawData.connectionCount : 0,
        savedPostCount: 0,
        savedProjectCount: 0,
        savedOpportunityCount: 0,
        reputation: {
            knowledge: typeof rawRep.knowledge === 'number' ? rawRep.knowledge : 0,
            contribution: typeof rawRep.contribution === 'number' ? rawRep.contribution : 0,
            innovation: typeof rawRep.innovation === 'number' ? rawRep.innovation : 0,
            collaboration: typeof rawRep.collaboration === 'number' ? rawRep.collaboration : 0,
        },
        onboardingCompleted: Boolean(rawData.onboardingCompleted),
        profileCompletion: 0,
        createdAt: rawData.createdAt,
        isVerified: rawData.isVerified === true || rawData.verified === true,
        ...(department ? { department } : {}),
        ...(college ? { college } : {}),
    };
}

/**
 * Extract one compact, readable contextual line from safe public profile fields.
 */
export function extractContextualDetail(fields: {
    department?: string;
    college?: string;
    headline?: string;
    skills?: string[];
    interests?: string[];
    location?: string;
}): string {
    const department = sanitizeString(fields.department, 32);
    const college = sanitizeString(fields.college, 36);
    if (department && college) {
        return `${department} · ${college}`;
    }
    if (department) return department;
    if (college) return college;

    const headline = sanitizeString(fields.headline, 64);
    if (headline) return headline;

    const skills = Array.isArray(fields.skills) ? fields.skills.filter(Boolean) : [];
    if (skills.length > 0) {
        return skills.slice(0, 2).join(' · ');
    }

    const interests = Array.isArray(fields.interests) ? fields.interests.filter(Boolean) : [];
    if (interests.length > 0) {
        return interests.slice(0, 2).join(' · ');
    }

    const location = sanitizeString(fields.location, 40);
    if (location) return location;

    return '';
}

/**
 * Project a raw Firestore user document into a strictly public member summary.
 * Returns null if the account is non-discoverable, disabled/deleted, or incomplete.
 */
export function projectPublicMemberProfile(
    docId: string,
    rawData: Record<string, unknown> | null | undefined,
): PublicMemberProfile | null {
    if (!rawData || typeof rawData !== 'object') return null;
    if (!isDiscoverableAccount(rawData)) return null;

    const uid = sanitizeString(rawData.uid, 128) || sanitizeString(docId, 128);
    if (!uid) return null;

    const username = normalizeHandle(rawData.username);
    const rawDisplayName = sanitizeString(rawData.displayName, 80);
    const displayName = rawDisplayName || username;

    if (!displayName && !username) return null;

    const photoURL = sanitizeAvatarUrl(rawData.photoURL);
    const headline = sanitizeString(rawData.headline, 96);
    const skills = sanitizeStringList(rawData.skills, 10, 32);
    const interests = sanitizeStringList(rawData.interests, 10, 32);
    const location = sanitizeString(rawData.location, 48);
    const department = sanitizeString(rawData.department, 40);
    const college = sanitizeString(rawData.college ?? rawData.institution ?? rawData.university, 48);
    const isVerified = rawData.isVerified === true || rawData.verified === true;

    const contextualDetail = extractContextualDetail({
        department,
        college,
        headline,
        skills,
        interests,
        location,
    });

    return {
        uid,
        username,
        displayName,
        photoURL,
        headline,
        skills,
        interests,
        location,
        department,
        college,
        isVerified,
        contextualDetail,
    };
}

function toTitleCase(input: string): string {
    return input
        .split(' ')
        .filter(Boolean)
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
        .join(' ');
}

function tokenizeKeywords(text: string): string[] {
    return text
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((token) => token.length >= 3 && !HEADLINE_STOP_WORDS.has(token));
}

/**
 * Pure case-insensitive matching and ranking over public member candidates.
 * Matches displayName and username, excludes current user, and ranks closest matches first.
 */
export function scoreAndFilterSearchMatches(
    candidates: PublicMemberProfile[],
    rawQuery: string,
    excludeUid?: string | null,
    maxResults = 8,
): PublicMemberProfile[] {
    const normalized = normalizeSearchQuery(rawQuery);
    if (!normalized) return [];

    const queryTokens = normalized.split(' ').filter(Boolean);
    const deduped = new Map<string, PublicMemberProfile>();
    for (const candidate of candidates) {
        if (!candidate?.uid) continue;
        if (excludeUid && candidate.uid === excludeUid) continue;
        if (!deduped.has(candidate.uid)) {
            deduped.set(candidate.uid, candidate);
        }
    }

    const scored: { profile: PublicMemberProfile; score: number }[] = [];

    for (const profile of deduped.values()) {
        const displayLower = profile.displayName.toLowerCase();
        const usernameLower = profile.username.toLowerCase();
        let score = 0;

        if (usernameLower && usernameLower === normalized) {
            score = 100;
        } else if (displayLower === normalized) {
            score = 95;
        } else if (usernameLower && usernameLower.startsWith(normalized)) {
            score = 85;
        } else if (displayLower.startsWith(normalized)) {
            score = 80;
        } else {
            const displayWords = displayLower.split(/[\s._-]+/).filter(Boolean);
            if (displayWords.some((word) => word.startsWith(normalized))) {
                score = 70;
            } else if (displayLower.includes(normalized)) {
                score = 55;
            } else if (usernameLower && usernameLower.includes(normalized)) {
                score = 50;
            } else if (queryTokens.length > 1) {
                const combined = `${displayLower} ${usernameLower}`;
                if (queryTokens.every((token) => combined.includes(token))) {
                    score = 45;
                }
            }
        }

        if (score > 0) {
            scored.push({ profile, score });
        }
    }

    scored.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        const nameCmp = a.profile.displayName.localeCompare(b.profile.displayName, undefined, {
            sensitivity: 'base',
        });
        if (nameCmp !== 0) return nameCmp;
        return a.profile.username.localeCompare(b.profile.username);
    });

    return scored.slice(0, maxResults).map((entry) => entry.profile);
}

function deterministicHash(input: string, seed: number): number {
    let h = 2166136261 ^ seed;
    for (let i = 0; i < input.length; i++) {
        h ^= input.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}

/**
 * Modular suggestion scoring and gentle rotation for Suggested Profiles.
 * Prefers members sharing skills, interests, department/college, location, or headline focus.
 */
export function rankSuggestedProfiles(
    candidates: PublicMemberProfile[],
    currentUserProfile?: Partial<InvoxUser> | null,
    excludeUid?: string | null,
    maxResults = 5,
    rotationSeed = 0,
): PublicMemberProfile[] {
    const deduped = new Map<string, PublicMemberProfile>();
    for (const candidate of candidates) {
        if (!candidate?.uid) continue;
        if (excludeUid && candidate.uid === excludeUid) continue;
        if (!deduped.has(candidate.uid)) {
            deduped.set(candidate.uid, candidate);
        }
    }

    const userSkills = new Set(
        sanitizeStringList(currentUserProfile?.skills).map((s) => s.toLowerCase()),
    );
    const userInterests = new Set(
        sanitizeStringList(currentUserProfile?.interests).map((s) => s.toLowerCase()),
    );
    const rawProfileAny = (currentUserProfile ?? {}) as Record<string, unknown>;
    const userDepartment = sanitizeString(rawProfileAny.department, 40).toLowerCase();
    const userCollege = sanitizeString(
        rawProfileAny.college ?? rawProfileAny.institution ?? rawProfileAny.university,
        48,
    ).toLowerCase();
    const userLocation = sanitizeString(currentUserProfile?.location, 48).toLowerCase();
    const userHeadlineTokens = new Set(
        tokenizeKeywords(sanitizeString(currentUserProfile?.headline, 96)),
    );

    const scored = Array.from(deduped.values()).map((profile) => {
        let affinityScore = 0;

        for (const skill of profile.skills) {
            if (userSkills.has(skill.toLowerCase())) affinityScore += 4;
        }
        for (const interest of profile.interests) {
            if (userInterests.has(interest.toLowerCase())) affinityScore += 3;
        }
        if (userDepartment && profile.department && profile.department.toLowerCase() === userDepartment) {
            affinityScore += 5;
        }
        if (userCollege && profile.college && profile.college.toLowerCase() === userCollege) {
            affinityScore += 5;
        }
        if (userLocation && profile.location && profile.location.toLowerCase() === userLocation) {
            affinityScore += 2;
        }
        if (userHeadlineTokens.size > 0 && profile.headline) {
            const candidateTokens = tokenizeKeywords(profile.headline);
            for (const token of candidateTokens) {
                if (userHeadlineTokens.has(token)) affinityScore += 1.5;
            }
        }

        // Light quality bonus so complete profiles surface cleanly over sparse ones
        let qualityScore = 0;
        if (profile.contextualDetail) qualityScore += 1;
        if (profile.photoURL) qualityScore += 0.5;
        if (profile.username) qualityScore += 0.5;

        // Bucket affinity scores so similarly relevant peers rotate smoothly on refresh/session
        const bucket = Math.floor((affinityScore + qualityScore) / 2);
        const tieHash = deterministicHash(profile.uid, rotationSeed);

        return {
            profile,
            affinityScore,
            bucket,
            tieHash,
        };
    });

    scored.sort((a, b) => {
        if (b.bucket !== a.bucket) return b.bucket - a.bucket;
        if (b.affinityScore !== a.affinityScore) return b.affinityScore - a.affinityScore;
        return a.tieHash - b.tieHash;
    });

    return scored.slice(0, maxResults).map((entry) => entry.profile);
}

/**
 * Fetch a bounded public sample of INVOX members from Firestore `users`,
 * strictly scoped to the current authenticated UID so cache never leaks across sessions.
 */
async function getBoundedPublicDirectorySample(
    currentUid: string | null,
    forceRefresh = false,
): Promise<PublicMemberProfile[]> {
    const now = Date.now();
    if (
        !forceRefresh &&
        directoryCache &&
        directoryCache.ownerUid === currentUid &&
        now - directoryCache.fetchedAt < CACHE_TTL_MS
    ) {
        return directoryCache.profiles;
    }

    const usersRef = collection(db, COLLECTIONS.users);
    const q = query(usersRef, limit(DIRECTORY_SAMPLE_LIMIT));
    const snapshot = await getDocs(q);

    const profiles: PublicMemberProfile[] = [];
    snapshot.forEach((docSnap) => {
        const projected = projectPublicMemberProfile(
            docSnap.id,
            docSnap.data() as Record<string, unknown>,
        );
        if (projected) {
            profiles.push(projected);
        }
    });

    directoryCache = {
        ownerUid: currentUid,
        fetchedAt: now,
        profiles,
    };

    return profiles;
}

/**
 * Search real public INVOX member profiles by display name or username.
 * Combines bounded Firestore prefix queries (`username` and `displayName`) with a bounded
 * session-cached directory slice for case-insensitive substring matching without scanning
 * the entire collection or modifying Firestore schemas.
 */
export async function searchPublicProfiles({
    query: rawQuery,
    excludeUid = null,
    maxResults = 8,
}: SearchPublicProfilesParams): Promise<PublicMemberProfile[]> {
    const normalized = normalizeSearchQuery(rawQuery);
    if (!normalized) return [];

    const trimmedRaw = rawQuery.trim().replace(/^@+/, '').replace(/\s+/g, ' ');
    const titleCased = toTitleCase(trimmedRaw);
    const usersRef = collection(db, COLLECTIONS.users);

    const queries: Promise<PublicMemberProfile[]>[] = [];

    // 1. Bounded lowercase username prefix query (mirrors services/usernameService.ts)
    const usernamePrefixQuery = query(
        usersRef,
        where('username', '>=', normalized),
        where('username', '<=', `${normalized}\uf8ff`),
        limit(PREFIX_QUERY_LIMIT),
    );
    queries.push(
        getDocs(usernamePrefixQuery).then((snap) => {
            const list: PublicMemberProfile[] = [];
            snap.forEach((d) => {
                const p = projectPublicMemberProfile(d.id, d.data() as Record<string, unknown>);
                if (p) list.push(p);
            });
            return list;
        }),
    );

    // 2. Bounded displayName prefix query (raw casing + Title Case if different)
    const displayPrefixes = Array.from(new Set([trimmedRaw, titleCased].filter(Boolean)));
    for (const prefix of displayPrefixes) {
        const displayPrefixQuery = query(
            usersRef,
            where('displayName', '>=', prefix),
            where('displayName', '<=', `${prefix}\uf8ff`),
            limit(PREFIX_QUERY_LIMIT),
        );
        queries.push(
            getDocs(displayPrefixQuery).then((snap) => {
                const list: PublicMemberProfile[] = [];
                snap.forEach((d) => {
                    const p = projectPublicMemberProfile(d.id, d.data() as Record<string, unknown>);
                    if (p) list.push(p);
                });
                return list;
            }),
        );
    }

    // 3. Bounded cached public directory slice for case-insensitive substring matching
    queries.push(getBoundedPublicDirectorySample(excludeUid ?? null, false));

    const settled = await Promise.allSettled(queries);
    const fulfilled: PublicMemberProfile[] = [];
    let firstError: unknown = null;
    let succeededCount = 0;

    for (const outcome of settled) {
        if (outcome.status === 'fulfilled') {
            succeededCount += 1;
            fulfilled.push(...outcome.value);
        } else if (!firstError) {
            firstError = outcome.reason;
        }
    }

    if (succeededCount === 0 && firstError) {
        throw firstError;
    }

    return scoreAndFilterSearchMatches(fulfilled, rawQuery, excludeUid, maxResults);
}

/**
 * Fetch real suggested INVOX member profiles tailored to the current user when available.
 * Never returns fake or hardcoded profiles; excludes the current user and non-discoverable accounts.
 */
export async function fetchSuggestedProfiles({
    currentUserProfile,
    excludeUid = null,
    maxResults = 5,
    rotationSeed = 0,
    forceRefresh = false,
}: FetchSuggestedProfilesParams): Promise<PublicMemberProfile[]> {
    const sample = await getBoundedPublicDirectorySample(excludeUid ?? null, forceRefresh);
    return rankSuggestedProfiles(
        sample,
        currentUserProfile,
        excludeUid,
        maxResults,
        rotationSeed,
    );
}
