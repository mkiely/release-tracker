import { describe, expect, it } from 'vitest';
import { backlogPath, planPath, sprintPath, streamPath, teamPathForReleasePath, unassignedPath } from './routes';

describe('plan paths', () => {
  it('nests every plan screen under its team', () => {
    expect(planPath('team_1')).toBe('/teams/team_1');
    expect(sprintPath('team_1', 'sp2')).toBe('/teams/team_1/sprints/sp2');
    expect(streamPath('team_1', 'ws1')).toBe('/teams/team_1/streams/ws1');
    expect(backlogPath('team_1')).toBe('/teams/team_1/backlog');
    expect(unassignedPath('team_1')).toBe('/teams/team_1/unassigned');
  });
});

describe('teamPathForReleasePath', () => {
  const redirects = { rel_nexus: 'team_integrations' };

  it('moves a surviving release id (the team id) to the same screen under /teams', () => {
    expect(teamPathForReleasePath('/releases/team_core', redirects)).toBe('/teams/team_core');
    expect(teamPathForReleasePath('/releases/team_core/sprints/sp3', redirects)).toBe('/teams/team_core/sprints/sp3');
  });

  it('follows the seed choice map for a retired release id', () => {
    expect(teamPathForReleasePath('/releases/rel_nexus/streams/ws9', redirects)).toBe('/teams/team_integrations/streams/ws9');
    expect(teamPathForReleasePath('/releases/rel_nexus', undefined)).toBe('/teams/rel_nexus');
  });

  it('leaves anything else alone', () => {
    expect(teamPathForReleasePath('/teams/team_core', redirects)).toBeNull();
    expect(teamPathForReleasePath('/releases', redirects)).toBeNull();
    expect(teamPathForReleasePath('/', redirects)).toBeNull();
  });
});
