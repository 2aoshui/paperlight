import { Check } from 'lucide-react';
import { THEMES, type Theme } from '../themes';

interface ThemePickerProps {
  theme: Theme;
  onChange: (theme: Theme) => void;
  compact?: boolean;
}

export function ThemePicker({ theme, onChange, compact }: ThemePickerProps) {
  return (
    <div className="pl-theme-cards" role="group" aria-label="纸感主题">
      {THEMES.map((item) => (
        <button
          key={item.id}
          type="button"
          className="pl-theme-card"
          aria-pressed={theme.id === item.id}
          aria-label={item.name}
          title={`${item.name} · ${item.desc}`}
          onClick={() => onChange(item)}
        >
          <span className="pl-theme-preview" data-theme={item.id} aria-hidden="true">
            <span className="pl-theme-sample">Aa</span>
            <span className="pl-theme-lines" />
          </span>
          <span className="pl-theme-name">
            {compact ? item.name.split(' ')[0] : item.name}
            {theme.id === item.id && (
              <span className="pl-theme-check">
                <Check size={11} strokeWidth={3} />
              </span>
            )}
          </span>
          {!compact && <span className="pl-theme-desc">{item.desc}</span>}
        </button>
      ))}
    </div>
  );
}
