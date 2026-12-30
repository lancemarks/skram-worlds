import { Moon, Sun, type LucideIcon } from 'lucide-react';
import { brandingOverrides } from './branding.overrides';

// A fork edits branding.overrides.ts only.
export interface Theme {
  /** What the browser remembers, and the class on <html>. 'light' is the light skin; any other name builds on the dark one. */
  name: string;
  icon: LucideIcon;
  /** Unset, the translated Light or Dark. */
  label?: string;
  /** Remembered names that now mean this theme, from a build with another list. */
  replaces?: string[];
}

export interface Branding {
  name: string;
  logo: string;
  favicon: string;
  /** Beside the sidebar logo. Unset, the translated `minecraftPanel`. */
  sidebarTitle?: string;
  links: {
    source: string;
    issues: string;
    documentation: string;
    basedOn?: { label: string; href: string };
  };
  starCounter: boolean;
  /** Where this build's releases live. Set, the version label links there in place of upstream's update notice. */
  releaseUrl?: (version: string) => string;
  themes: {
    /** In the order the choices are shown. Two make the header control a toggle, more make it a menu. */
    list: Theme[];
    default: string;
    /** Offer System, which follows the device between 'light' and 'dark'. */
    system: boolean;
    /** Under the Theme heading in Preferences. Unset, the translated `themeDesc`, which speaks of System. */
    description?: string;
  };
}

const defaults: Branding = {
  name: 'Minepanel',
  logo: '/images/minepanel-logo.svg',
  favicon: '/favicon.ico',
  links: {
    source: 'https://github.com/Ketbome/minepanel',
    issues: 'https://github.com/Ketbome/minepanel/issues/new/choose',
    documentation: 'https://minepanel.ketbome.com',
  },
  starCounter: true,
  themes: {
    list: [
      { name: 'dark', icon: Moon },
      { name: 'light', icon: Sun },
    ],
    default: 'dark',
    system: true,
  },
};

export const branding: Branding = { ...defaults, ...brandingOverrides };
