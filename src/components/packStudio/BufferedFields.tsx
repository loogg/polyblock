import { useEffect, useState } from 'react';

interface BufferedInputProps {
  value: string;
  syncKey?: string;
  className?: string;
  style?: React.CSSProperties;
  placeholder?: string;
  title?: string;
  disabled?: boolean;
  onChangeValue: (rawText: string) => void;
}

/**
 * Controlled text input for parsed values (comma-separated params, presets, etc.)
 * that preserves trailing delimiters/whitespace while focused and syncs cleanly
 * on blur or external updates (e.g. switching items or clicking quick-fill buttons).
 */
export function BufferedTextInput({
  value,
  syncKey,
  className,
  style,
  placeholder,
  title,
  disabled,
  onChangeValue,
}: BufferedInputProps) {
  const [local, setLocal] = useState(value);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setLocal(value);
    }
  }, [value, focused, syncKey]);

  useEffect(() => {
    setLocal(value);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncKey]);

  return (
    <input
      type="text"
      className={className}
      style={style}
      value={local}
      placeholder={placeholder}
      title={title}
      disabled={disabled}
      onFocus={() => setFocused(true)}
      onBlur={() => {
        setFocused(false);
        setLocal(value);
      }}
      onChange={(e) => {
        const next = e.target.value;
        setLocal(next);
        onChangeValue(next);
      }}
    />
  );
}

interface BufferedTextareaProps {
  value: string;
  syncKey?: string;
  rows?: number;
  className?: string;
  style?: React.CSSProperties;
  placeholder?: string;
  title?: string;
  disabled?: boolean;
  onChangeValue: (rawText: string) => void;
}

/**
 * Controlled textarea for multiline parsed values (imports, dropdown options, screen lines, marks)
 * that never swallows Enter/blank lines while the user is actively typing.
 */
export function BufferedTextarea({
  value,
  syncKey,
  rows = 2,
  className,
  style,
  placeholder,
  title,
  disabled,
  onChangeValue,
}: BufferedTextareaProps) {
  const [local, setLocal] = useState(value);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setLocal(value);
    }
  }, [value, focused, syncKey]);

  useEffect(() => {
    setLocal(value);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncKey]);

  return (
    <textarea
      className={className}
      style={style}
      rows={rows}
      value={local}
      placeholder={placeholder}
      title={title}
      disabled={disabled}
      onFocus={() => setFocused(true)}
      onBlur={() => {
        setFocused(false);
        setLocal(value);
      }}
      onChange={(e) => {
        const next = e.target.value;
        setLocal(next);
        onChangeValue(next);
      }}
    />
  );
}
