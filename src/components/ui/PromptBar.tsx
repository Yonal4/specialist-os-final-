import React, { useRef } from 'react';
import { Paperclip, Sparkles } from 'lucide-react';
import { Button, IconButton } from './Button';

interface PromptBarProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: (value: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  showSparkle?: boolean;
  onAttach?: (fileName: string) => void;
  onAttachFiles?: (files: File[]) => void;
  accept?: string;
  multiple?: boolean;
  disabled?: boolean;
}

export function PromptBar({
  value,
  onChange,
  onSubmit,
  placeholder = 'Ask anything or upload your documents…',
  ariaLabel = 'Ask',
  showSparkle = false,
  onAttach,
  onAttachFiles,
  accept = '.txt,.csv,.md,.json,.xml,.pdf,.png,.jpg,.jpeg,.webp',
  multiple = true,
  disabled = false,
}: PromptBarProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (disabled) return;
    onSubmit(value);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(e.target.files || []);
    if (selected.length > 0) {
      if (onAttachFiles) {
        onAttachFiles(selected);
      } else if (onAttach) {
        onAttach(selected[0]!.name);
      }
    }
    e.target.value = '';
  };

  return (
    <form className="glass ask" onSubmit={handleFormSubmit}>
      {showSparkle && (
        <Sparkles
          size={18}
          style={{ color: 'var(--p)', flexShrink: 0 }}
          aria-hidden="true"
        />
      )}
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={ariaLabel}
        disabled={disabled}
      />
      <input
        ref={fileInputRef}
        type="file"
        accept={accept}
        multiple={multiple}
        style={{ display: 'none' }}
        onChange={handleFileChange}
        aria-hidden="true"
      />
      <IconButton
        aria-label="Attach"
        title="Attach file"
        disabled={disabled}
        onClick={() => fileInputRef.current?.click()}
      >
        <Paperclip size={16} />
      </IconButton>
      <Button type="submit" disabled={disabled}>
        Send
      </Button>
    </form>
  );
}
