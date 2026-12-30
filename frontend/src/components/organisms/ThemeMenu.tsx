'use client';

import { useEffect, useState } from 'react';
import { useTheme } from 'next-themes';
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useLanguage } from '@/lib/hooks/useLanguage';
import { themeChoices, themeFor } from '@/lib/themes';

// The header control when branding lists more than two themes.
export function ThemeMenu() {
  const { t } = useLanguage();
  const { theme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const name = themeFor(mounted ? theme : undefined);
  useEffect(() => {
    if (mounted && theme !== name) setTheme(name);
  }, [mounted, theme, name, setTheme]);

  const choices = themeChoices(t);
  const { icon: Icon, label } = choices.find((choice) => choice.name === name) ?? choices[0];
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        aria-label={`${t('themeTitle')}: ${label}`}
        className="mc-slot hidden h-11 w-11 items-center justify-center text-gray-400 transition-colors hover:text-[var(--mc-emerald)] sm:flex"
      >
        <Icon className="h-5 w-5" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-48" aria-label={t('themeTitle')}>
        <DropdownMenuRadioGroup value={name} onValueChange={setTheme}>
          {choices.map((choice) => (
            <DropdownMenuRadioItem key={choice.name} value={choice.name} className="gap-3 py-2 font-minecraft">
              <choice.icon data-palette={choice.name} className="h-5 w-5" />
              {choice.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
