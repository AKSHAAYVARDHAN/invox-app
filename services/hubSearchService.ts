import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { db } from '../firebase';
import {
    PublicMemberProfile,
    normalizeSearchQuery,
    searchPublicProfiles,
} from './peopleDiscoveryService';
import { Team, TeamJoinPolicy, getTeam, isHubCrew } from './teamService';

export const HUB_SEARCH_MIN_QUERY_LENGTH = 2;

export interface HubCrewSearchResult {
    id: string;
    name: string;
    description: string;
    avatarUrl: string | null;
    memberCount: number;
    joinPolicy: TeamJoinPolicy;
    isMember: boolean;
    ownerName?: string;
}

export interface HubGlobalSearchResult {
    people: PublicMemberProfile[];
    crews: HubCrewSearchResult[];
    peopleError: string | null;
    crewsError: string | null;
}

interface CrewDirectoryCache {
    fetchedAt: number;
    uid: string | null;
    crews: Team[];
}

const CREW_DIRECTORY_CACHE_TTL_MS = 2 * 60 * 1000;
let crewDirectoryCache: CrewDirectoryCache | null = null;

export const clearHubSearchCache = (): void => {
    crewDirectoryCache = null;
};

const isPrivateCrew = (team: Team): boolean => {
    const raw = team as Team & {
        visibility?: string;
        isPrivate?: boolean;
        discoverable?: boolean;
        archived?: boolean;
        deleted?: boolean;
    };
    if (raw.deleted === true || raw.archived === true) return true;
    if (raw.isPrivate === true) return true;
    if (raw.discoverable === false) return true;
    if (typeof raw.visibility === 'string' && raw.visibility.toLowerCase() === 'private') {
        return true;
    }
    return false;
};

const isUserCrewMember = (team: Team, uid?: string | null): boolean => {
    if (!uid) return false;
    if (team.ownerId === uid) return true;
    return Array.isArray(team.memberIds) && team.memberIds.includes(uid);
};

const mapTeamToCrewSearchResult = (
    team: Team,
    currentUid?: string | null
): HubCrewSearchResult => {
    const raw = team as Team & { avatarUrl?: string | null };
    const memberCount =
        typeof team.memberCount === 'number' && team.memberCount > 0
            ? team.memberCount
            : Array.isArray(team.memberIds)
            ? team.memberIds.length
            : 1;

    return {
        id: team.id,
        name: (team.name || 'Untitled Crew').trim(),
        description: typeof team.description === 'string' ? team.description.trim() : '',
        avatarUrl: raw.avatarUrl || team.ownerAvatar || null,
        memberCount,
        joinPolicy: team.joinPolicy === 'approval_required' ? 'approval_required' : 'open',
        isMember: isUserCrewMember(team, currentUid),
        ownerName: team.ownerName,
    };
};

const scoreCrewMatch = (crew: HubCrewSearchResult, normalizedQuery: string): number => {
    const name = crew.name.toLowerCase();
    const description = crew.description.toLowerCase();

    if (!name && !description) return 0;

    let score = 0;

    if (name === normalizedQuery) {
        score = Math.max(score, 120);
    } else if (name.startsWith(normalizedQuery)) {
        score = Math.max(score, 100);
    } else if (
        name
            .split(/[\s._-]+/)
            .some((token) => token.length > 0 && token.startsWith(normalizedQuery))
    ) {
        score = Math.max(score, 85);
    } else if (name.includes(normalizedQuery)) {
        score = Math.max(score, 65);
    }

    if (description && description.includes(normalizedQuery)) {
        score = Math.max(score, 40);
    }

    const queryTokens = normalizedQuery.split(/\s+/).filter(Boolean);
    if (queryTokens.length > 1) {
        const haystack = `${name} ${description}`;
        if (queryTokens.every((token) => haystack.includes(token))) {
            score = Math.max(score, 55);
        }
    }

    return score;
};

const loadDiscoverableCrewDirectory = async (
    currentUid?: string | null
): Promise<Team[]> => {
    const cacheKey = currentUid || null;
    if (
        crewDirectoryCache &&
        crewDirectoryCache.uid === cacheKey &&
        Date.now() - crewDirectoryCache.fetchedAt < CREW_DIRECTORY_CACHE_TTL_MS
    ) {
        return crewDirectoryCache.crews;
    }

    const teamsRef = collection(db, 'teams');
    const crewMap = new Map<string, Team>();

    // Query 1: Global discoverable Hub Crews (bounded, requires no composite index)
    const globalHubCrewsQuery = query(
        teamsRef,
        where('scope', '==', 'hub_crews'),
        limit(50)
    );

    // Query 2: Current user's own crews (covers legacy hub crews & ensures instant access)
    const memberCrewsPromise = currentUid
        ? getDocs(
              query(teamsRef, where('memberIds', 'array-contains', currentUid), limit(40))
          )
        : Promise.resolve(null);

    const [globalResult, memberResult] = await Promise.allSettled([
        getDocs(globalHubCrewsQuery),
        memberCrewsPromise,
    ]);

    const addSnapToMap = (snap: Awaited<ReturnType<typeof getDocs>> | null) => {
        if (!snap) return;
        snap.docs.forEach((docSnap) => {
            const team: Team = {
                id: docSnap.id,
                ...(docSnap.data() as Omit<Team, 'id'>),
            };
            if (!isHubCrew(team)) return;
            if (isPrivateCrew(team) && !isUserCrewMember(team, currentUid)) return;
            crewMap.set(team.id, team);
        });
    };

    if (globalResult.status === 'fulfilled') {
        addSnapToMap(globalResult.value);
    }
    if (memberResult.status === 'fulfilled') {
        addSnapToMap(memberResult.value);
    }

    // Fallback discovery when global /teams list rules haven't been deployed yet:
    // Hydrate active Hub crew invitations (bounded) via getTeam (permitted by `allow get`)
    if (globalResult.status === 'rejected' && currentUid) {
        try {
            const invitesRef = collection(db, 'teamInvitations');
            const activeInvitesQuery = query(
                invitesRef,
                where('projectId', '==', 'hub_crew'),
                limit(25)
            );
            const invSnap = await getDocs(activeInvitesQuery);
            const candidateTeamIds = new Set<string>();
            invSnap.docs.forEach((d) => {
                const data = d.data() as { teamId?: string; status?: string };
                if (
                    data.status === 'active' &&
                    typeof data.teamId === 'string' &&
                    data.teamId &&
                    !crewMap.has(data.teamId)
                ) {
                    candidateTeamIds.add(data.teamId);
                }
            });

            const idsToFetch = Array.from(candidateTeamIds).slice(0, 15);
            const hydrated = await Promise.allSettled(idsToFetch.map((id) => getTeam(id)));
            hydrated.forEach((res) => {
                if (res.status !== 'fulfilled' || !res.value) return;
                const team = res.value;
                if (!isHubCrew(team)) return;
                if (isPrivateCrew(team) && !isUserCrewMember(team, currentUid)) return;
                crewMap.set(team.id, team);
            });
        } catch {
            // Silently keep whatever crews were already discovered
        }
    }

    // Only surface an error if BOTH primary queries failed and nothing was retrieved
    if (
        globalResult.status === 'rejected' &&
        memberResult.status === 'rejected' &&
        crewMap.size === 0
    ) {
        throw globalResult.reason || memberResult.reason || new Error('Failed to search crews.');
    }

    const crews = Array.from(crewMap.values());
    crewDirectoryCache = {
        fetchedAt: Date.now(),
        uid: cacheKey,
        crews,
    };

    return crews;
};

export const searchDiscoverableCrews = async ({
    query: rawQuery,
    currentUid,
    maxResults = 6,
}: {
    query: string;
    currentUid?: string | null;
    maxResults?: number;
}): Promise<HubCrewSearchResult[]> => {
    const normalized = normalizeSearchQuery(rawQuery);
    if (normalized.length < HUB_SEARCH_MIN_QUERY_LENGTH) {
        return [];
    }

    const directory = await loadDiscoverableCrewDirectory(currentUid);

    return directory
        .map((team) => {
            const item = mapTeamToCrewSearchResult(team, currentUid);
            return {
                item,
                score: scoreCrewMatch(item, normalized),
            };
        })
        .filter((entry) => entry.score > 0)
        .sort((a, b) => {
            if (b.score !== a.score) return b.score - a.score;
            if (b.item.memberCount !== a.item.memberCount) {
                return b.item.memberCount - a.item.memberCount;
            }
            return a.item.name.localeCompare(b.item.name);
        })
        .slice(0, maxResults)
        .map((entry) => entry.item);
};

export const searchHubGlobal = async ({
    query: rawQuery,
    currentUid,
    maxPeople = 6,
    maxCrews = 6,
}: {
    query: string;
    currentUid?: string | null;
    maxPeople?: number;
    maxCrews?: number;
}): Promise<HubGlobalSearchResult> => {
    const normalized = normalizeSearchQuery(rawQuery);
    if (normalized.length < HUB_SEARCH_MIN_QUERY_LENGTH) {
        return {
            people: [],
            crews: [],
            peopleError: null,
            crewsError: null,
        };
    }

    const [peopleRes, crewsRes] = await Promise.allSettled([
        searchPublicProfiles({
            query: rawQuery,
            excludeUid: currentUid || undefined,
            maxResults: maxPeople,
        }),
        searchDiscoverableCrews({
            query: rawQuery,
            currentUid,
            maxResults: maxCrews,
        }),
    ]);

    return {
        people: peopleRes.status === 'fulfilled' ? peopleRes.value : [],
        crews: crewsRes.status === 'fulfilled' ? crewsRes.value : [],
        peopleError:
            peopleRes.status === 'rejected'
                ? 'Unable to load people results right now.'
                : null,
        crewsError:
            crewsRes.status === 'rejected'
                ? 'Unable to load crew results right now.'
                : null,
    };
};
