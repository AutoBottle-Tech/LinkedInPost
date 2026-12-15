import { KeyboardShortcutsDialog } from './KeyboardShortcutsDialog';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { googleLogout } from '@react-oauth/google';
import { WorkspaceChromeProvider } from './WorkspaceChromeProvider';
import { AppSidebar, type WorkspaceNavPage } from './AppSidebar';
import { readSidebarCollapsed, writeSidebarCollapsed } from './sidebarStorage';
import { WorkspaceHeader } from './WorkspaceHeader';
import { OfflineBanner } from './OfflineBanner';
import { type AppSession } from '../../services/backendApi';
import { type GoogleIdTokenProfile } from '../../utils/googleIdTokenProfile';

const STORED_ID_TOKEN_KEY = 'google_id_token';

export function WorkspaceShell({
  session,
  googleProfile,
  workspacePage,
  onLogoutComplete,
  /** When true, main does not scroll; children own scroll (e.g. topic review fills viewport). */
  lockMainScroll = false,
  /** Topic draft editor route: collapse the app sidebar for more editor width (restore when leaving if we auto-collapsed). */
  autoCollapseMainSidebar = false,
  children,
}: {
  session: AppSession;
  googleProfile?: GoogleIdTokenProfile | null;
  workspacePage: WorkspaceNavPage;
  onLogoutComplete: () => void;
  lockMainScroll?: boolean;
  autoCollapseMainSidebar?: boolean;
  children: ReactNode;
}) {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => readSidebarCollapsed());
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const menuOpenerRef = useRef<HTMLElement | null>(null);
  const openMobileSidebar = () => {
    menuOpenerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setMobileSidebarOpen(true);
  };
  const changeMobileSidebarOpen = (open: boolean) => {
    setMobileSidebarOpen(open);
    if (!open) {
      const opener = menuOpenerRef.current;
      menuOpenerRef.current = null;
      // Restore focus after the drawer becomes inert so it is not stolen back.
      if (opener) window.setTimeout(() => opener.focus(), 0);
    }
  };
  /** On the editor route, user may expand the rail via toggle; otherwise we keep it collapsed for width. */
  const [editorSidebarExpanded, setEditorSidebarExpanded] = useState(false);

  // Collapse the rail whenever we enter the editor route (autoCollapseMainSidebar becomes true).
  // Does nothing when leaving — the user's expanded state is intentionally preserved until next entry.
  useEffect(() => {
    if (autoCollapseMainSidebar) {
      setEditorSidebarExpanded(false); // eslint-disable-line react-hooks/set-state-in-effect
    }
  }, [autoCollapseMainSidebar]);

  const sidebarRailCollapsed = autoCollapseMainSidebar ? !editorSidebarExpanded : sidebarCollapsed;
  const effectiveMobileSidebarOpen = autoCollapseMainSidebar ? false : mobileSidebarOpen;

  const toggleCollapsed = () => {
    if (autoCollapseMainSidebar) {
      setEditorSidebarExpanded((prev) => !prev);
      return;
    }
    setSidebarCollapsed((prev) => {
      const next = !prev;
      writeSidebarCollapsed(next);
      return next;
    });
  };

  const handleLogout = useCallback(() => {
    googleLogout();
    try {
      localStorage.removeItem(STORED_ID_TOKEN_KEY);
    } catch {
      /* ignore */
    }
    onLogoutComplete();
  }, [onLogoutComplete]);

  return (
    <WorkspaceChromeProvider>
      <KeyboardShortcutsDialog />
      <a
        href="#workspace-main"
        className="sr-only left-4 top-4 z-[100] rounded-xl bg-ink px-4 py-2 text-sm font-semibold text-primary-fg shadow-lg focus:fixed focus:not-sr-only focus:inline-flex focus:min-h-11 focus:items-center"
      >
        Skip to main content
      </a>
      <div className="flex min-h-screen w-full items-stretch bg-transparent">
        <AppSidebar
          collapsed={sidebarRailCollapsed}
          onToggleCollapsed={toggleCollapsed}
          session={session}
          googleProfile={googleProfile ?? null}
          mobileOpen={effectiveMobileSidebarOpen}
          onMobileOpenChange={changeMobileSidebarOpen}
        />

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <WorkspaceHeader
            workspacePage={workspacePage}
            onOpenMobileSidebar={openMobileSidebar}
            onLogout={handleLogout}
          />
          <OfflineBanner />
          <main
            id="workspace-main"
            tabIndex={-1}
            className={
              lockMainScroll
                ? 'flex min-h-0 flex-1 flex-col overflow-hidden px-4 py-6 outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-6'
                : 'flex min-h-0 flex-1 flex-col px-4 py-6 outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-6'
            }
          >
            {children}
          </main>
        </div>
      </div>
    </WorkspaceChromeProvider>
  );
}
