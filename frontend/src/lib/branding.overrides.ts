import { Eye, Flame, Sprout } from 'lucide-react';
import type { Branding } from './branding';

const repository = 'https://github.com/lancemarks/skram-worlds';

// For stock Minepanel, empty this and drop layout.tsx's import of app/skram-worlds.css.
export const brandingOverrides: Partial<Branding> = {
  name: 'Skram Worlds',
  logo: '/images/skram-worlds-logo.svg',
  favicon: '/images/skram-worlds-logo.svg',
  sidebarTitle: 'Skram Worlds',
  links: {
    source: repository,
    issues: `${repository}/issues`,
    documentation: 'https://minepanel.ketbome.com',
    basedOn: { label: 'Based on Minepanel', href: 'https://github.com/Ketbome/minepanel' },
  },
  starCounter: false,
  releaseUrl: (version) => `${repository}/releases/tag/v${version}`,
  // The palettes are in app/skram-worlds.css.
  themes: {
    list: [
      { name: 'light', label: 'Overworld', icon: Sprout, replaces: ['system'] },
      { name: 'nether', label: 'Nether', icon: Flame },
      { name: 'end', label: 'The End', icon: Eye, replaces: ['dark'] },
    ],
    default: 'light',
    system: false,
    description: 'How the panel looks in this browser.',
  },
};
