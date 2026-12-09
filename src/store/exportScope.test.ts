// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_EXPORT_SCOPE, ExportScopePrefs } from './exportScope';

describe('ExportScopePrefs', () => {
  beforeEach(() => localStorage.clear());

  it('defaults to all for a plan with no stored choice', () => {
    expect(ExportScopePrefs.get('team_1', false)).toBe('all');
    expect(DEFAULT_EXPORT_SCOPE).toBe('all');
  });

  it('round-trips a non-default choice per plan', () => {
    ExportScopePrefs.set('team_1', 'filters');
    expect(ExportScopePrefs.get('team_1', true)).toBe('filters');
    // Other plans keep their own choice.
    expect(ExportScopePrefs.get('team_2', true)).toBe('all');
  });

  it('drops the entry when set back to the default rather than storing it', () => {
    ExportScopePrefs.set('team_1', 'filters');
    ExportScopePrefs.set('team_1', 'all');
    expect(localStorage.getItem('release-tracker:exportScope')).toBe('{}');
    expect(ExportScopePrefs.get('team_1', true)).toBe('all');
  });

  it('degrades a stored "filters" choice to the default when no facet is active', () => {
    ExportScopePrefs.set('team_1', 'filters');
    expect(ExportScopePrefs.get('team_1', true)).toBe('filters');
    expect(ExportScopePrefs.get('team_1', false)).toBe('all');
  });

  it('reads a retired scope from before team sync as the default', () => {
    // 'current-build' and 'all-builds' were the v34 scopes; neither exists now.
    localStorage.setItem('release-tracker:exportScope', JSON.stringify({ team_1: 'current-build', team_2: 'all-builds' }));
    expect(ExportScopePrefs.get('team_1', false)).toBe('all');
    expect(ExportScopePrefs.get('team_2', false)).toBe('all');
  });

  it('ignores a corrupt or unknown stored value', () => {
    localStorage.setItem('release-tracker:exportScope', JSON.stringify({ team_1: 'nonsense' }));
    expect(ExportScopePrefs.get('team_1', false)).toBe('all');
    localStorage.setItem('release-tracker:exportScope', 'not json');
    expect(ExportScopePrefs.get('team_1', false)).toBe('all');
  });
});
