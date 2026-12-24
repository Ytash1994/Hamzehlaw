import { useEffect, useState } from 'react';

const THEME_STORAGE_KEY = 'maktabi_theme';

/**
 * Shared light/dark theme hook used across the main office app and standalone Law2 portal.
 * Persists preference solely in localStorage (no remote telemetry or user data).
 */
export function useThemeMode(): [boolean, (next: boolean | ((prev: boolean) => boolean)) => void] {
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem(THEME_STORAGE_KEY) === 'dark';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem(THEME_STORAGE_KEY, darkMode ? 'dark' : 'light');
    } catch {
      // Ignore storage quota or restricted-mode errors
    }
  }, [darkMode]);

  return [darkMode, setDarkMode];
}
