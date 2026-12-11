import { Bell, HelpCircle, Menu, Search, User } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { NotificationItem, RouteId } from '../../types';
import { IconButton } from '../ui';
import { WorkspaceSwitcher } from '../workspace/WorkspaceSwitcher';
import { NotificationPanel } from './NotificationPanel';
import { UserProfileMenu } from './UserProfileMenu';

interface TopBarProps {
  activeWorkspace: string;
  notifications: NotificationItem[];
  notificationsOpen: boolean;
  profileMenuOpen: boolean;
  onToggleMobileMenu: () => void;
  onOpenSearch: () => void;
  onToggleNotifications: () => void;
  onCloseNotifications: () => void;
  onMarkNotificationRead: (id: string) => void;
  onMarkAllNotificationsRead: () => void;
  onClearNotifications: () => void;
  onToggleProfileMenu: () => void;
  onCloseProfileMenu: () => void;
  onNavigate: (route: RouteId) => void;
}

function getInitials(name?: string | null): string {
  if (!name) return '';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function TopBar({
  activeWorkspace,
  notifications,
  notificationsOpen,
  profileMenuOpen,
  onToggleMobileMenu,
  onOpenSearch,
  onToggleNotifications,
  onCloseNotifications,
  onMarkNotificationRead,
  onMarkAllNotificationsRead,
  onClearNotifications,
  onToggleProfileMenu,
  onCloseProfileMenu,
  onNavigate,
}: TopBarProps) {
  const { user } = useAuth();
  const hasUnread = notifications.some((n) => n.unread);
  const initials = getInitials(user?.displayName || user?.email);

  return (
    <header className="top">
      <IconButton
        className="mobile-menu-btn"
        aria-label="Open navigation menu"
        onClick={onToggleMobileMenu}
      >
        <Menu size={18} />
      </IconButton>

      <button
        type="button"
        className="glass search"
        onClick={onOpenSearch}
        aria-label="Search anything"
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          <Search size={15} style={{ flexShrink: 0 }} />
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            Search anything…
          </span>
        </span>
        <span className="search-shortcut" style={{ fontSize: 12, fontWeight: 600 }}>
          ⌘ + K
        </span>
      </button>

      <div className="sp" />

      <WorkspaceSwitcher onNavigate={onNavigate} />

      <IconButton
        data-notification-trigger="true"
        aria-label="Notifications"
        aria-expanded={notificationsOpen}
        active={notificationsOpen}
        hasBadge={hasUnread}
        onClick={onToggleNotifications}
        title="Notifications"
      >
        <Bell size={18} />
      </IconButton>

      <IconButton
        aria-label="Help"
        onClick={() => onNavigate('help')}
        title="Help center"
      >
        <HelpCircle size={18} />
      </IconButton>

      <button
        type="button"
        data-profile-trigger="true"
        className="av"
        aria-label={
          user?.displayName
            ? `Open user profile menu for ${user.displayName}`
            : 'Open user profile menu'
        }
        aria-expanded={profileMenuOpen}
        onClick={onToggleProfileMenu}
        title={user?.displayName || 'Account'}
      >
        {initials || <User size={16} />}
      </button>

      <NotificationPanel
        isOpen={notificationsOpen}
        notifications={notifications}
        onClose={onCloseNotifications}
        onMarkRead={onMarkNotificationRead}
        onMarkAllRead={onMarkAllNotificationsRead}
        onClearAll={onClearNotifications}
        onNavigate={onNavigate}
      />

      <UserProfileMenu
        isOpen={profileMenuOpen}
        activeWorkspace={activeWorkspace}
        onClose={onCloseProfileMenu}
        onNavigate={onNavigate}
      />
    </header>
  );
}
