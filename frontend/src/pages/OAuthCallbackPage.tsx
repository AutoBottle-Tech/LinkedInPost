import { Navigate, useLocation } from 'react-router-dom';
import { WORKSPACE_PATHS } from '../features/topic-navigation/utils/workspaceRoutes';

/**
 * Landing route for the full-page OAuth fallback (`/oauth/callback?connected=<provider>` or
 * `?connect_error=<provider>`) used when the browser blocked the popup. It forwards the result to the
 * Connections page, where the app-level handler shows a toast and refreshes the connection status.
 */
export function OAuthCallbackPage() {
  const location = useLocation();
  return <Navigate to={`${WORKSPACE_PATHS.connections}${location.search}`} replace />;
}
