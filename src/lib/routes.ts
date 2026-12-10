// The app's URLs, in one place.
//
// Since Phase 3 of docs/team-timeline.md a plan lives under its team: /teams/:id,
// with its sprints, streams, backlog and unassigned list beneath. The release-era
// /releases/:id/... links still arrive — bookmarks, old share messages, the
// summary viewer's "open in app" — so they redirect to the same screen under the
// team, through the seed choice's map when the release id was retired.
//
// Pure: the router renders, this only says where.

export const planPath = (teamId: string): string => `/teams/${teamId}`;
export const sprintPath = (teamId: string, sprintId: string): string => `${planPath(teamId)}/sprints/${sprintId}`;
export const streamPath = (teamId: string, wsId: string): string => `${planPath(teamId)}/streams/${wsId}`;
export const backlogPath = (teamId: string): string => `${planPath(teamId)}/backlog`;
export const unassignedPath = (teamId: string): string => `${planPath(teamId)}/unassigned`;

/**
 * Where a release-era path now lives: `/releases/<id>/<rest>` → `/teams/<team>/<rest>`,
 * where `<team>` is the redirect map's entry for a retired release id, else the id
 * itself (since schema v34 a surviving release's id IS its team's). Null for any
 * path that isn't a release path.
 */
export function teamPathForReleasePath(
  pathname: string,
  redirects: Readonly<Record<string, string>> | undefined,
): string | null {
  const m = /^\/releases\/([^/]+)(\/.*)?$/.exec(pathname);
  if (!m) return null;
  const id = decodeURIComponent(m[1]);
  return `${planPath(redirects?.[id] ?? id)}${m[2] ?? ''}`;
}
