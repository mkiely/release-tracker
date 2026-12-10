import { Navigate, useLocation } from 'react-router-dom';
import { teamPathForReleasePath } from '../lib/routes';
import { useStore } from '../store/store';

/** A release-era URL: send it to the same screen under its team (lib/routes). */
export function LegacyReleaseRedirect() {
  const { pathname, search, hash } = useLocation();
  const redirects = useStore((s) => s.meta.releaseRedirects);
  return <Navigate to={`${teamPathForReleasePath(pathname, redirects) ?? '/'}${search}${hash}`} replace />;
}
