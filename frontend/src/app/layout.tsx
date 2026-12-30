import type React from 'react';
import type { Metadata } from 'next';
import { ThemeProvider } from 'next-themes';
import { Archivo, Archivo_Black, JetBrains_Mono } from 'next/font/google';
import { PublicEnvScript } from '@/components/PublicEnvScript';
import { SeasonLayer } from '@/components/organisms/season';
import { Toaster } from '@/components/ui/sonner';
import { branding } from '@/lib/branding';
import { LanguageProvider } from '@/lib/hooks/useLanguage';
import { MotionProvider } from '@/lib/providers/motion-provider';
import { themeProviderProps } from '@/lib/themes';
import './globals.css';
import './skram-worlds.css';

const archivo = Archivo({
  subsets: ['latin', 'latin-ext'],
  variable: '--font-archivo',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin', 'cyrillic'],
  weight: ['400', '700'],
  variable: '--font-jetbrains-mono',
  display: 'swap',
});

const archivoBlack = Archivo_Black({
  subsets: ['latin', 'latin-ext'],
  weight: '400',
  variable: '--font-archivo-black',
  display: 'swap',
});

export const metadata: Metadata = {
  title: branding.name,
  description: 'Minecraft Server Management Panel',
  icons: {
    icon: branding.favicon.endsWith('.svg') ? { url: branding.favicon, type: 'image/svg+xml', sizes: 'any' } : branding.favicon,
  },
};

export default function RootLayout({ children }: { readonly children: React.ReactNode }) {
  return (
    <html lang="en" translate="no" suppressHydrationWarning className={`${archivo.variable} ${archivoBlack.variable} ${jetbrainsMono.variable}`}>
      <head>
        {/* The panel ships its own translations; browser translation rewrites
            React-owned text nodes and breaks hydration. */}
        <meta name="google" content="notranslate" />
        <PublicEnvScript />
      </head>
      <body>
        {/* Dark is the panel's own look; `:root` holds it, `.light` overrides it. */}
        <ThemeProvider attribute="class" storageKey="minepanel-theme" disableTransitionOnChange {...themeProviderProps}>
          <MotionProvider>
            <LanguageProvider>
              {children}
              <SeasonLayer />
              <Toaster />
            </LanguageProvider>
          </MotionProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
