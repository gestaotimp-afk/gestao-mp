export type AppThemeMode = 'dark' | 'clean';

const THEME_STORAGE_KEY = 'mp_ti_theme_v1';

export function readStoredThemeMode(): AppThemeMode {
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === 'clean' || raw === 'dark') {
      return raw;
    }
  } catch {
    // Ignore storage restrictions
  }
  return 'dark';
}

export function applyThemeMode(mode: AppThemeMode): void {
  const root = document.documentElement;
  if (mode === 'dark') {
    root.classList.add('dark');
    root.style.colorScheme = 'dark';
  } else {
    root.classList.remove('dark');
    root.style.colorScheme = 'light';
  }
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, mode);
  } catch {
    // Ignore storage restrictions
  }
}
