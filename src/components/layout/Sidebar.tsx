import React from 'react';
import {
  Activity,
  ArrowLeftRight,
  BarChart3,
  BookOpen,
  Briefcase,
  Building2,
  Check,
  CreditCard,
  FileText,
  Home,
  Link2,
  MessageSquare,
  Megaphone,
  Settings,
  Sparkles,
  User,
  Users,
} from 'lucide-react';
import { NAV_ITEMS } from '../../config/navigation';
import { useAuth } from '../../contexts/AuthContext';
import { RouteId } from '../../types';

interface SidebarProps {
  currentRoute: RouteId;
  activeWorkspace: string;
  collapsed: boolean;
  mobileOpen: boolean;
  onToggleCollapse: () => void;
  onCloseMobile: () => void;
  onNavigate: (route: RouteId) => void;
  onOpenProfile: () => void;
}

const NAV_ICONS: Record<string, React.ReactNode> = {
  dashboard: <Home size={19} />,
  'ai-workspace': <MessageSquare size={19} />,
  'company-workspace': <Building2 size={19} />,
  'sales-customers': <Briefcase size={19} />,
  marketing: <Megaphone size={19} />,
  agents: <Sparkles size={19} />,
  knowledge: <BookOpen size={19} />,
  documents: <FileText size={19} />,
  workflows: <ArrowLeftRight size={19} />,
  approvals: <Check size={19} />,
  activity: <Activity size={19} />,
  analytics: <BarChart3 size={19} />,
  integrations: <Link2 size={19} />,
  team: <Users size={19} />,
  billing: <CreditCard size={19} />,
  settings: <Settings size={19} />,
};

function getInitials(name?: string | null): string {
  if (!name) return '';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function Sidebar({
  currentRoute,
  activeWorkspace,
  collapsed,
  mobileOpen,
  onToggleCollapse,
  onCloseMobile,
  onNavigate,
  onOpenProfile,
}: SidebarProps) {
  const { user } = useAuth();
  const initials = getInitials(user?.displayName || user?.email);

  const handleItemClick = (route: RouteId) => {
    onNavigate(route);
    onCloseMobile();
  };

  return (
    <>
      {mobileOpen && (
        <div
          className="sos-mobile-backdrop"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}
      <aside
        className={`sos-sidebar ${collapsed ? 'c' : ''} ${
          mobileOpen ? 'mobile-open' : ''
        }`.trim()}
      >
        <button
          type="button"
          className="sos-logo"
          onClick={() => {
            if (mobileOpen) {
              onCloseMobile();
            } else {
              onToggleCollapse();
            }
          }}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          <i className="sos-logo-mark" aria-hidden="true">
            ✦
          </i>
          <div className="lb">
            Specialist OS
            <small>Your AI workforce</small>
          </div>
        </button>

        <nav className="sos-nav" aria-label="Main navigation">
          {NAV_ITEMS.map((item) => {
            const isActive = currentRoute === item.id;
            return (
              <a
                key={item.id}
                href={`#${item.id}`}
                className={`sos-nav-item ${isActive ? 'on' : ''}`}
                onClick={(e) => {
                  e.preventDefault();
                  handleItemClick(item.id);
                }}
                title={collapsed ? item.label : undefined}
              >
                {NAV_ICONS[item.id]}
                <span className="lb">{item.label}</span>
              </a>
            );
          })}
        </nav>

        <button
          type="button"
          className="prof"
          onClick={() => {
            onOpenProfile();
            onCloseMobile();
          }}
          title={user?.displayName || 'Account'}
        >
          <div className="av" aria-hidden="true">
            {initials || <User size={16} />}
          </div>
          <div className="lb" style={{ minWidth: 0, overflow: 'hidden' }}>
            <div style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {user?.displayName || 'Account'}
            </div>
            <small style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {activeWorkspace || user?.email || 'Not signed in'}
            </small>
          </div>
        </button>
      </aside>
    </>
  );
}
