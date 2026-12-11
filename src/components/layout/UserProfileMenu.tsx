import { useEffect, useRef } from 'react';
import { CreditCard, HelpCircle, LogOut, Settings, User, Users } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { RouteId } from '../../types';
import { StatusTag } from '../ui';

interface UserProfileMenuProps {
  isOpen: boolean;
  activeWorkspace: string;
  onClose: () => void;
  onNavigate: (route: RouteId) => void;
}

function getInitials(name?: string | null): string {
  if (!name) return '';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function UserProfileMenu({
  isOpen,
  activeWorkspace,
  onClose,
  onNavigate,
}: UserProfileMenuProps) {
  const { user, logout, isActionLoading } = useAuth();
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (
        menuRef.current &&
        !menuRef.current.contains(target) &&
        !target.closest('[data-profile-trigger="true"]')
      ) {
        onClose();
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const initials = getInitials(user?.displayName || user?.email);

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label="User profile menu"
      className="glass-popover"
      style={{
        position: 'absolute',
        top: 'calc(100% + 10px)',
        right: 0,
        width: 'min(300px, calc(100vw - 32px))',
        padding: 14,
        zIndex: 45,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          paddingBottom: 12,
          borderBottom: '1px solid rgba(119, 122, 150, 0.14)',
        }}
      >
        <div className="av" aria-hidden="true">
          {initials || <User size={16} />}
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <span
              style={{
                fontWeight: 700,
                fontSize: 14,
                color: 'var(--t)',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {user?.displayName || 'Account'}
            </span>
            {user ? (
              <StatusTag
                status={user.emailVerified ? 'ok' : 'wa'}
                label={user.emailVerified ? 'Verified' : 'Unverified'}
              />
            ) : (
              <StatusTag status="off" label="Not signed in" />
            )}
          </div>
          <div
            style={{
              fontSize: 12,
              color: 'var(--t2)',
              marginTop: 2,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {user?.email || activeWorkspace || 'No active session'}
          </div>
        </div>
      </div>

      <div style={{ paddingTop: 8, display: 'flex', flexDirection: 'column', gap: 2 }}>
        <button
          type="button"
          role="menuitem"
          className="sos-dropdown-item"
          onClick={() => {
            onNavigate('team');
            onClose();
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <Users size={15} /> Team members
          </span>
        </button>
        <button
          type="button"
          role="menuitem"
          className="sos-dropdown-item"
          onClick={() => {
            onNavigate('billing');
            onClose();
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <CreditCard size={15} /> Billing &amp; plans
          </span>
        </button>
        <button
          type="button"
          role="menuitem"
          className="sos-dropdown-item"
          onClick={() => {
            onNavigate('settings');
            onClose();
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <Settings size={15} /> Account &amp; settings
          </span>
        </button>
        <button
          type="button"
          role="menuitem"
          className="sos-dropdown-item"
          onClick={() => {
            onNavigate('help');
            onClose();
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <HelpCircle size={15} /> Help center
          </span>
        </button>
        {user && (
          <div
            style={{
              marginTop: 4,
              paddingTop: 6,
              borderTop: '1px solid rgba(119, 122, 150, 0.14)',
            }}
          >
            <button
              type="button"
              role="menuitem"
              className="sos-dropdown-item"
              disabled={isActionLoading}
              onClick={() => {
                onClose();
                void logout();
              }}
              style={{ color: '#b91c1c' }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <LogOut size={15} /> Sign out
              </span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
