import { useEffect, useRef, useState } from 'react';
import { BellOff, CheckCheck } from 'lucide-react';
import { NotificationItem, RouteId } from '../../types';
import { Button, StatusTag } from '../ui';

interface NotificationPanelProps {
  isOpen: boolean;
  notifications: NotificationItem[];
  onClose: () => void;
  onMarkRead: (id: string) => void;
  onMarkAllRead: () => void;
  onClearAll: () => void;
  onNavigate: (route: RouteId) => void;
}

export function NotificationPanel({
  isOpen,
  notifications,
  onClose,
  onMarkRead,
  onMarkAllRead,
  onClearAll,
  onNavigate,
}: NotificationPanelProps) {
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (
        panelRef.current &&
        !panelRef.current.contains(target) &&
        !target.closest('[data-notification-trigger="true"]')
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

  const unreadCount = notifications.filter((n) => n.unread).length;
  const visible =
    filter === 'unread'
      ? notifications.filter((n) => n.unread)
      : notifications;

  return (
    <div
      ref={panelRef}
      role="region"
      aria-label="Notifications panel"
      className="glass-popover sos-notification-panel"
    >
      <div className="ch" style={{ marginBottom: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <h2 className="sos-h2">Notifications</h2>
          {unreadCount > 0 && <StatusTag status="wa" label={`${unreadCount} new`} />}
        </div>
        {notifications.length > 0 && (
          <button
            type="button"
            onClick={onMarkAllRead}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
          >
            <CheckCheck size={14} /> Mark read
          </button>
        )}
      </div>

      <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
        <Button
          size="sm"
          variant={filter === 'all' ? 'primary' : 'outline'}
          onClick={() => setFilter('all')}
        >
          All
        </Button>
        <Button
          size="sm"
          variant={filter === 'unread' ? 'primary' : 'outline'}
          onClick={() => setFilter('unread')}
        >
          Unread ({unreadCount})
        </Button>
        {notifications.length > 0 && (
          <button
            type="button"
            onClick={onClearAll}
            style={{
              marginLeft: 'auto',
              border: 0,
              background: 'none',
              color: 'var(--t2)',
              fontSize: 12,
              fontWeight: 600,
              cursor: 'pointer',
              fontFamily: 'inherit',
            }}
          >
            Clear all
          </button>
        )}
      </div>

      <div style={{ maxHeight: 300, overflowY: 'auto' }}>
        {visible.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '24px 12px', color: 'var(--t2)' }}>
            <BellOff size={20} style={{ margin: '0 auto 8px', color: 'var(--p)' }} />
            <div style={{ fontWeight: 700, fontSize: 13, color: 'var(--t)' }}>
              No notifications
            </div>
            <p className="sub" style={{ margin: '4px 0 0', fontSize: 12 }}>
              Real workspace alerts will appear here.
            </p>
          </div>
        ) : (
          visible.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onMarkRead(item.id);
                onNavigate(item.route);
                onClose();
              }}
              className="row"
              style={{
                width: '100%',
                background: item.unread ? 'rgba(112, 71, 245, 0.05)' : 'transparent',
                borderRadius: 12,
                padding: '10px 10px',
                borderLeft: 0,
                borderRight: 0,
                borderTop: 0,
                cursor: 'pointer',
                textAlign: 'left',
                fontFamily: 'inherit',
                alignItems: 'flex-start',
              }}
            >
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  {item.unread && (
                    <span
                      style={{
                        width: 7,
                        height: 7,
                        borderRadius: '50%',
                        background: 'var(--p)',
                        flexShrink: 0,
                      }}
                    />
                  )}
                  <span style={{ fontWeight: 700, color: 'var(--t)', fontSize: 13 }}>
                    {item.title}
                  </span>
                </div>
                <div
                  style={{
                    color: 'var(--t2)',
                    fontSize: 12,
                    marginTop: 3,
                    lineHeight: 1.4,
                  }}
                >
                  {item.detail}
                </div>
              </div>
              <small style={{ flexShrink: 0 }}>{item.time}</small>
            </button>
          ))
        )}
      </div>
    </div>
  );
}
