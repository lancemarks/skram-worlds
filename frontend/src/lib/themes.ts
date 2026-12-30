import { Monitor, type LucideIcon } from 'lucide-react';
import { branding, type Theme } from './branding';
import type { TranslationKey } from './translations';

// Everything that offers or applies a theme reads branding.themes through here.
type Translate = (key: TranslationKey) => string;
export interface ThemeChoice {
  name: string;
  icon: LucideIcon;
  label: string;
}

const { list, system } = branding.themes;

export const themeProviderProps = {
  themes: list.map(({ name }) => name),
  defaultTheme: branding.themes.default,
  enableSystem: system,
  // A replaced name gets its successor's class before the first paint; ThemeMenu then stores the successor.
  value: Object.fromEntries(list.flatMap(({ name, replaces = [] }) => [name, ...replaces].map((kept) => [kept, name]))),
  // next-themes knows the scheme of 'light' and 'dark' only. Other themes set color-scheme in their CSS.
  enableColorScheme: list.every(({ name }) => name === 'light' || name === 'dark'),
};

const choice = ({ name, icon, label }: Theme, t: Translate): ThemeChoice => ({ name, icon, label: label ?? t(name === 'light' ? 'themeLight' : 'themeDark') });

export const themeChoices = (t: Translate): ThemeChoice[] => list.map((theme) => choice(theme, t));

export const themePreferences = (t: Translate): ThemeChoice[] => [...themeChoices(t), ...(system ? [{ name: 'system', icon: Monitor, label: t('themeSystem') }] : [])];

/** For the command palette. */
export function themeActions(t: Translate, current?: string): ThemeChoice[] {
  if (list.length > 2) return themeChoices(t).map((theme) => ({ ...theme, label: `${t('themeTitle')}: ${theme.label}` }));
  return list.filter(({ name }) => name !== current).slice(0, 1).map(({ name, icon }) => ({ name, icon, label: t(name === 'light' ? 'themeSwitchToLight' : 'themeSwitchToDark') }));
}

/** The listed theme a remembered name stands for. */
export const themeFor = (kept?: string) => list.find(({ name, replaces }) => name === kept || replaces?.includes(kept ?? ''))?.name ?? branding.themes.default;
