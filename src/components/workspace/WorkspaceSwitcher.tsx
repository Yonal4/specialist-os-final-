import { useEffect, useRef, useState } from 'react';
import { Building2, Check, ChevronDown, Plus } from 'lucide-react';
import { useWorkspace } from '../../contexts/WorkspaceContext';
import type { RouteId } from '../../types';
import { CompanyLogoMark } from './CompanyLogoMark';

interface WorkspaceSwitcherProps {
  onNavigate: (route: RouteId) => void;
}

export function WorkspaceSwitcher({ onNavigate }: WorkspaceSwitcherProps) {
  const {
    organizations,
    activeBundle,
    loading,
    mutating,
    switchOrganization,
    setCreateModalOpen,
  } = useWorkspace();

  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  if (loading && organizations.length === 0) {
    return (
      <div
        className="btn o sm"
        style={{ cursor: 'default', opacity: 0.75 }}
        aria-label="Loading company workspaces"
      >
        <Building2 size={14} />
        <span>Loading…</span>
      </div>
    );
  }

  return (
    <div ref={containerRef} style={{ position: 'relative', flexShrink: 0 }}>
      <button
        type="button"
        className="btn o sm"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="Switch company workspace"
        disabled={mutating}
        onClick={() => setOpen((prev) => !prev)}
        style={{
          maxWidth: 210,
          padding: '6px 11px',
          background: 'rgba(255, 255, 255, 0.72)',
        }}
      >
        {activeBundle ? (
          <CompanyLogoMark
            name={activeBundle.organization.name}
            logoUrl={activeBundle.organization.logoUrl}
            brandColor={activeBundle.organization.brandColor}
            brandSecondaryColor={activeBundle.profile.brandSecondaryColor}
            size={22}
            radius={7}
          />
        ) : (
          <Building2 size={15} />
        )}
        <span
          style={{
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            color: 'var(--t)',
          }}
        >
          {activeBundle ? activeBundle.organization.name : 'Create company'}
        </span>
        <ChevronDown
          size={14}
          style={{
            flexShrink: 0,
            transition: 'transform 0.2s',
            transform: open ? 'rotate(180deg)' : 'rotate(0deg)',
          }}
        />
      </button>

      {open && (
        <div
          className="glass-popover sos-dropdown-menu"
          role="listbox"
          aria-label="Company workspaces"
          style={{ width: 270, right: 0 }}
        >
          <div
            style={{
              padding: '4px 10px 8px',
              fontSize: 11,
              fontWeight: 700,
              textTransform: 'uppercase',
              letterSpacing: '0.04em',
              color: 'var(--t2)',
            }}
          >
            Company workspaces
          </div>

          {organizations.length === 0 ? (
            <div
              style={{
                padding: '8px 10px 12px',
                fontSize: 12,
                color: 'var(--t2)',
              }}
            >
              No company workspace created yet.
            </div>
          ) : (
            organizations.map((item) => {
              const isSelected =
                activeBundle?.organization.id === item.organization.id;
              return (
                <button
                  key={item.organization.id}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={`sos-dropdown-item ${isSelected ? 'selected' : ''}`}
                  onClick={() => {
                    setOpen(false);
                    if (!isSelected) {
                      void switchOrganization(item.organization.id);
                    }
                  }}
                >
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 9,
                      minWidth: 0,
                    }}
                  >
                    <CompanyLogoMark
                      name={item.organization.name}
                      logoUrl={item.organization.logoUrl}
                      brandColor={item.organization.brandColor}
                      brandSecondaryColor={item.profile.brandSecondaryColor}
                      size={26}
                      radius={8}
                    />
                    <span style={{ minWidth: 0, textAlign: 'left' }}>
                      <span
                        style={{
                          display: 'block',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {item.organization.name}
                      </span>
                      <span
                        style={{
                          display: 'block',
                          fontSize: 11,
                          fontWeight: 500,
                          color: 'var(--t2)',
                        }}
                      >
                        {item.organization.industry} · {item.membership.role}
                      </span>
                    </span>
                  </span>
                  {isSelected && <Check size={14} style={{ flexShrink: 0 }} />}
                </button>
              );
            })
          )}

          <div
            style={{
              marginTop: 6,
              paddingTop: 6,
              borderTop: '1px solid rgba(119, 122, 150, 0.14)',
              display: 'flex',
              flexDirection: 'column',
              gap: 2,
            }}
          >
            <button
              type="button"
              className="sos-dropdown-item"
              onClick={() => {
                setOpen(false);
                setCreateModalOpen(true);
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <Plus size={14} /> Create new company
              </span>
            </button>
            {activeBundle && (
              <button
                type="button"
                className="sos-dropdown-item"
                onClick={() => {
                  setOpen(false);
                  onNavigate('company-workspace');
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <Building2 size={14} /> Open company workspace
                </span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
