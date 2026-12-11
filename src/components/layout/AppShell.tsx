import React, { useCallback, useEffect, useState } from 'react';
import { useWorkspace } from '../../contexts/WorkspaceContext';
import { apiClient } from '../../lib/api';
import { markApprovalNotificationsReadInFirestore } from '../../lib/firebase';
import { ApprovalNotificationRecord, NotificationItem, RouteId } from '../../types';
import { CommandSearchModal } from './CommandSearchModal';
import { Sidebar } from './Sidebar';
import { TopBar } from './TopBar';

interface AppShellProps {
  currentRoute: RouteId;
  activeWorkspace: string;
  onNavigate: (route: RouteId) => void;
  children: React.ReactNode;
}

function formatShortNotificationTime(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  const diffMin = Math.floor((Date.now() - dt.getTime()) / 60000);
  if (diffMin < 1) return 'Now';
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  return dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function mapApprovalNotification(record: ApprovalNotificationRecord): NotificationItem {
  return {
    id: record.id,
    title: record.title,
    detail: record.message,
    time: formatShortNotificationTime(record.createdAt),
    unread: !record.read,
    route: 'approvals',
  };
}

export function AppShell({
  currentRoute,
  activeWorkspace,
  onNavigate,
  children,
}: AppShellProps) {
  const { activeOrganizationId } = useWorkspace();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);

  const loadNotifications = useCallback(async () => {
    if (!activeOrganizationId) {
      setNotifications([]);
      return;
    }
    try {
      const res = await apiClient.approvals.listNotifications(activeOrganizationId);
      setNotifications(res.notifications.map(mapApprovalNotification));
    } catch {
      // Non-fatal background notification refresh
    }
  }, [activeOrganizationId]);

  useEffect(() => {
    void loadNotifications();
  }, [loadNotifications, currentRoute, notificationsOpen]);

  useEffect(() => {
    const onApprovalsUpdated = () => {
      void loadNotifications();
    };
    window.addEventListener('sos-approvals-updated', onApprovalsUpdated);
    return () => window.removeEventListener('sos-approvals-updated', onApprovalsUpdated);
  }, [loadNotifications]);

  useEffect(() => {
    if (!activeOrganizationId) return;
    const timer = window.setInterval(() => {
      void loadNotifications();
    }, 45000);
    return () => window.clearInterval(timer);
  }, [activeOrganizationId, loadNotifications]);

  useEffect(() => {
    const handleShortcut = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
        setNotificationsOpen(false);
        setProfileMenuOpen(false);
      }
    };
    window.addEventListener('keydown', handleShortcut);
    return () => window.removeEventListener('keydown', handleShortcut);
  }, []);

  const handleToggleNotifications = () => {
    setNotificationsOpen((prev) => !prev);
    setProfileMenuOpen(false);
  };

  const handleToggleProfileMenu = () => {
    setProfileMenuOpen((prev) => !prev);
    setNotificationsOpen(false);
  };

  const handleMarkNotificationRead = useCallback(
    (id: string) => {
      setNotifications((prev) =>
        prev.map((n) => (n.id === id ? { ...n, unread: false } : n))
      );
      if (!activeOrganizationId) return;
      void apiClient.approvals
        .markNotificationsRead({
          organizationId: activeOrganizationId,
          notificationId: id,
        })
        .then((res) => {
          void markApprovalNotificationsReadInFirestore(
            activeOrganizationId,
            res.notifications.filter((n) => n.id === id)
          ).catch(() => undefined);
        })
        .catch(() => undefined);
    },
    [activeOrganizationId]
  );

  const handleMarkAllNotificationsRead = useCallback(() => {
    setNotifications((prev) => prev.map((n) => ({ ...n, unread: false })));
    if (!activeOrganizationId) return;
    void apiClient.approvals
      .markNotificationsRead({
        organizationId: activeOrganizationId,
        markAll: true,
      })
      .then((res) => {
        void markApprovalNotificationsReadInFirestore(
          activeOrganizationId,
          res.notifications
        ).catch(() => undefined);
      })
      .catch(() => undefined);
  }, [activeOrganizationId]);

  const handleClearNotifications = useCallback(() => {
    setNotifications([]);
    if (!activeOrganizationId) return;
    void apiClient.approvals
      .markNotificationsRead({
        organizationId: activeOrganizationId,
        markAll: true,
      })
      .then((res) => {
        void markApprovalNotificationsReadInFirestore(
          activeOrganizationId,
          res.notifications
        ).catch(() => undefined);
      })
      .catch(() => undefined);
  }, [activeOrganizationId]);

  return (
    <div className="app-shell">
      <Sidebar
        currentRoute={currentRoute}
        activeWorkspace={activeWorkspace}
        collapsed={collapsed}
        mobileOpen={mobileOpen}
        onToggleCollapse={() => setCollapsed((prev) => !prev)}
        onCloseMobile={() => setMobileOpen(false)}
        onNavigate={onNavigate}
        onOpenProfile={() => setProfileMenuOpen(true)}
      />

      <main className="sos-main">
        <TopBar
          activeWorkspace={activeWorkspace}
          notifications={notifications}
          notificationsOpen={notificationsOpen}
          profileMenuOpen={profileMenuOpen}
          onToggleMobileMenu={() => setMobileOpen((prev) => !prev)}
          onOpenSearch={() => {
            setSearchOpen(true);
            setNotificationsOpen(false);
            setProfileMenuOpen(false);
          }}
          onToggleNotifications={handleToggleNotifications}
          onCloseNotifications={() => setNotificationsOpen(false)}
          onMarkNotificationRead={handleMarkNotificationRead}
          onMarkAllNotificationsRead={handleMarkAllNotificationsRead}
          onClearNotifications={handleClearNotifications}
          onToggleProfileMenu={handleToggleProfileMenu}
          onCloseProfileMenu={() => setProfileMenuOpen(false)}
          onNavigate={onNavigate}
        />

        <div>{children}</div>
      </main>

      <CommandSearchModal
        isOpen={searchOpen}
        onClose={() => setSearchOpen(false)}
        onNavigate={onNavigate}
      />
    </div>
  );
}
