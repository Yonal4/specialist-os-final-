import React, { useEffect, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import { NAV_ITEMS } from '../../config/navigation';
import { RouteId } from '../../types';

interface CommandSearchModalProps {
  isOpen: boolean;
  onClose: () => void;
  onNavigate: (route: RouteId) => void;
}

export function CommandSearchModal({
  isOpen,
  onClose,
  onNavigate,
}: CommandSearchModalProps) {
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [isOpen]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (isOpen) {
          onClose();
        }
      } else if (e.key === 'Escape' && isOpen) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const trimmed = query.trim().toLowerCase();
  const filtered = trimmed
    ? NAV_ITEMS.filter(
        (item) =>
          item.label.toLowerCase().includes(trimmed) ||
          item.description.toLowerCase().includes(trimmed)
      )
    : NAV_ITEMS;

  const handleSelect = (route: RouteId) => {
    onNavigate(route);
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Quick search"
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 60,
        background: 'rgba(23, 23, 43, 0.2)',
        backdropFilter: 'blur(6px)',
        display: 'grid',
        placeItems: 'start center',
        paddingTop: '12vh',
        paddingLeft: 16,
        paddingRight: 16,
      }}
    >
      <div
        className="glass-popover"
        onClick={(e: React.MouseEvent) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: 540,
          padding: 16,
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            paddingBottom: 12,
            borderBottom: '1px solid rgba(119, 122, 150, 0.15)',
          }}
        >
          <Search size={18} style={{ color: 'var(--p)', flexShrink: 0 }} />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to a workspace section…"
            style={{
              flex: 1,
              border: 0,
              background: 'transparent',
              outline: 0,
              font: 'inherit',
              fontSize: 15,
              color: 'var(--t)',
            }}
          />
          <button
            type="button"
            className="ic"
            onClick={onClose}
            aria-label="Close search"
            style={{ width: 32, height: 32, borderRadius: 10 }}
          >
            <X size={15} />
          </button>
        </div>

        <div style={{ marginTop: 10, maxHeight: 320, overflowY: 'auto' }}>
          {filtered.length === 0 ? (
            <div style={{ padding: '24px 12px', textAlign: 'center', color: 'var(--t2)', fontSize: 13 }}>
              No matching sections found.
            </div>
          ) : (
            filtered.map((item) => (
              <button
                key={item.id}
                type="button"
                className="row"
                onClick={() => handleSelect(item.id)}
                style={{
                  width: '100%',
                  background: 'transparent',
                  borderLeft: 0,
                  borderRight: 0,
                  borderTop: 0,
                  cursor: 'pointer',
                  textAlign: 'left',
                  padding: '10px 8px',
                  fontFamily: 'inherit',
                }}
              >
                <span style={{ fontWeight: 600, color: 'var(--t)' }}>{item.label}</span>
                <small>{item.description}</small>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
