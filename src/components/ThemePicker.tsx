import { useEffect, useRef, useState } from 'react';
import { Check, Palette } from 'lucide-react';
import { applyTheme, loadTheme, THEMES } from '../lib/themes';

/** Theme chooser in the top bar. The choice is applied and remembered at once. */
export default function ThemePicker() {
  const [theme, setTheme] = useState(loadTheme);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const choose = (id: string) => {
    setTheme(applyTheme(id));
    setOpen(false);
  };

  return (
    <div className="theme-picker" ref={rootRef}>
      <button
        className="btn icon ghost"
        onClick={() => setOpen((value) => !value)}
        title="Theme"
        aria-label="Choose a theme"
        aria-expanded={open}
      >
        <Palette size={16} />
      </button>
      {open && (
        <div className="theme-menu" role="menu" aria-label="Theme">
          <div className="theme-menu-head">Theme</div>
          <div className="theme-grid">
            {THEMES.map((item) => (
              <button
                key={item.id}
                role="menuitemradio"
                aria-checked={theme === item.id}
                className={`theme-item${theme === item.id ? ' active' : ''}`}
                onClick={() => choose(item.id)}
              >
                <span className="theme-dots" aria-hidden="true">
                  {item.swatch.map((color) => (
                    <span key={color} style={{ background: color }} />
                  ))}
                </span>
                <span className="theme-name">{item.name}</span>
                {theme === item.id && <Check size={12} />}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
