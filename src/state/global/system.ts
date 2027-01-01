import { atom } from 'jotai';

export enum EnumTheme {
  LIGHT = 1,
  DARK = 2,
}

/** Hub tells its theme before the app starts; without Hub the app is light. */
const hubTheme =
  typeof window === 'undefined'
    ? undefined
    : (window as { _qdnTheme?: unknown })._qdnTheme;
export const themeAtom = atom<EnumTheme>(
  hubTheme === 'dark' ? EnumTheme.DARK : EnumTheme.LIGHT
);
