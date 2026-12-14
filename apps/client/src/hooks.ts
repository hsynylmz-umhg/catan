import { useCallback, useMemo } from 'react';
import { RESOURCES, type Commodity, type DecreeCard, type Resource, type Terrain } from '@kervan/shared';
import { useStore } from './store';
import { translate, type Key, type TFn, type Vars } from './i18n';
import { THEMES, type Lang, type PieceKind, type ThemeDef } from './themes';

export function useLang(): Lang {
  return useStore((s) => s.settings.lang);
}

export function useT(): TFn {
  const lang = useLang();
  return useCallback((key: Key, vars?: Vars) => translate(lang, key, vars), [lang]);
}

export function useThemeDef(): ThemeDef {
  const override = useStore((s) => s.settings.themeOverride);
  const roomTheme = useStore((s) => s.room?.config.theme);
  return THEMES[override ?? roomTheme ?? 'anatolia'] ?? THEMES.anatolia;
}

export interface Names {
  res: (r: Resource) => string;
  terrain: (t: Terrain) => string;
  piece: (p: PieceKind) => string;
  card: (c: DecreeCard) => string;
  bandit: string;
  pirate: string;
  decree: string;
  /** Wardens commodity (paper / cloth / coin) in the theme's words. */
  com: (c: Commodity) => string;
  /** A resource or a commodity. */
  good: (x: Resource | Commodity) => string;
  barbarian: string;
  metropolis: string;
}

export function makeNames(theme: ThemeDef, lang: Lang): Names {
  return {
    res: (r) => theme.res[r][lang],
    terrain: (t) => theme.terrain[t][lang],
    piece: (p) => theme.piece[p][lang],
    card: (c) => theme.card[c][lang],
    bandit: theme.bandit[lang],
    pirate: theme.pirate[lang],
    decree: theme.decree[lang],
    com: (c) => theme.commodity[c][lang],
    good: (x) => ((RESOURCES as readonly string[]).includes(x) ? theme.res[x as Resource][lang] : theme.commodity[x as Commodity][lang]),
    barbarian: theme.barbarian[lang],
    metropolis: theme.metropolis[lang],
  };
}

export function useNames(): Names {
  const theme = useThemeDef();
  const lang = useLang();
  return useMemo(() => makeNames(theme, lang), [theme, lang]);
}
