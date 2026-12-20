import type { ThemePreset } from '@festive/shared';

export interface FestiveThemeConfig {
  id: ThemePreset;
  name: string;
  tagline: string;
  badge: string;
  bgWash: string;
  cardSurface: string;
  accentBg: string;
  accentText: string;
  accentBorder: string;
  sealBg: string;
  sealRing: string;
  wrapIcon: string;
  pillBg: string;
  pillText: string;
}

export const FESTIVE_THEMES: Record<ThemePreset, FestiveThemeConfig> = {
  CHRISTMAS_HEARTH: {
    id: 'CHRISTMAS_HEARTH',
    name: 'Christmas Hearth',
    tagline: 'Paper-craft pine boughs, cranberry ticking & winter sky',
    badge: '🎄 Hearth & Pine',
    bgWash:
      'bg-[radial-gradient(circle_at_15%_12%,rgba(220,232,240,0.85),transparent_48%),radial-gradient(circle_at_85%_82%,rgba(212,160,56,0.18),transparent_48%)] bg-[#f7f4ed]',
    cardSurface:
      'bg-[#fffdf8] text-[#221d1a] border-[#221d1a]/12 shadow-[0_18px_40px_rgba(34,29,26,0.08)]',
    accentBg: 'bg-[#c42336] hover:bg-[#a81c2c] text-white',
    accentText: 'text-[#c42336]',
    accentBorder: 'border-[#c42336]/25',
    sealBg: 'bg-[#154e34] text-[#f7f4ed]',
    sealRing: 'ring-[#d4a038]/55',
    wrapIcon: '🎁',
    pillBg: 'bg-[#dce8f0]',
    pillText: 'text-[#154e34]',
  },
  NEW_YEAR_MIDNIGHT: {
    id: 'NEW_YEAR_MIDNIGHT',
    name: 'New Year Midnight',
    tagline: 'Champagne gold stars, spruce ribbons & twilight sky',
    badge: '🥂 Midnight Gold',
    bgWash:
      'bg-[radial-gradient(circle_at_18%_12%,rgba(139,195,219,0.45),transparent_48%),radial-gradient(circle_at_82%_85%,rgba(212,160,56,0.24),transparent_48%)] bg-[#f7f4ed]',
    cardSurface:
      'bg-[#fffdf8] text-[#221d1a] border-[#d4a038]/35 shadow-[0_18px_40px_rgba(34,29,26,0.08)]',
    accentBg: 'bg-[#154e34] hover:bg-[#0f3b27] text-white',
    accentText: 'text-[#154e34]',
    accentBorder: 'border-[#d4a038]/40',
    sealBg: 'bg-[#154e34] text-[#f7f4ed]',
    sealRing: 'ring-[#d4a038]/65',
    wrapIcon: '✨',
    pillBg: 'bg-[#f3e7c9]',
    pillText: 'text-[#221d1a]',
  },
  LOHRI_BONFIRE: {
    id: 'LOHRI_BONFIRE',
    name: 'Lohri Bonfire',
    tagline: 'Warm amber embers, roasted til-gur & midnight dhol',
    badge: '🔥 Bonfire Ember',
    bgWash:
      'bg-[radial-gradient(circle_at_18%_12%,rgba(212,160,56,0.26),transparent_46%),radial-gradient(circle_at_82%_85%,rgba(196,35,54,0.14),transparent_48%)] bg-[#f7f4ed]',
    cardSurface:
      'bg-[#fffdf8] text-[#221d1a] border-[#d4a038]/40 shadow-[0_18px_40px_rgba(34,29,26,0.08)]',
    accentBg: 'bg-[#c42336] hover:bg-[#a81c2c] text-white',
    accentText: 'text-[#b45309]',
    accentBorder: 'border-[#d4a038]/40',
    sealBg: 'bg-[#7c2d12] text-[#fffdf8]',
    sealRing: 'ring-[#d4a038]/60',
    wrapIcon: '🪵',
    pillBg: 'bg-[#fae8d0]',
    pillText: 'text-[#7c2d12]',
  },
  PONGAL_HARVEST: {
    id: 'PONGAL_HARVEST',
    name: 'Pongal Harvest',
    tagline: 'Sunlit turmeric paper, sugarcane & painted kolam warmth',
    badge: '🌾 Sunlit Harvest',
    bgWash:
      'bg-[radial-gradient(circle_at_18%_12%,rgba(212,160,56,0.28),transparent_48%),radial-gradient(circle_at_82%_85%,rgba(21,78,52,0.14),transparent_48%)] bg-[#f7f4ed]',
    cardSurface:
      'bg-[#fffdf8] text-[#221d1a] border-[#154e34]/20 shadow-[0_18px_40px_rgba(34,29,26,0.08)]',
    accentBg: 'bg-[#154e34] hover:bg-[#0f3b27] text-white',
    accentText: 'text-[#154e34]',
    accentBorder: 'border-[#154e34]/25',
    sealBg: 'bg-[#154e34] text-[#fffdf8]',
    sealRing: 'ring-[#d4a038]/65',
    wrapIcon: '🏺',
    pillBg: 'bg-[#f4ebc4]',
    pillText: 'text-[#154e34]',
  },
  CUSTOM: {
    id: 'CUSTOM',
    name: 'Winter Frost',
    tagline: 'Crisp winter sky wash, ice-blue ticking & custom celebration',
    badge: '❄️ Custom Gathering',
    bgWash:
      'bg-[radial-gradient(circle_at_18%_12%,rgba(139,195,219,0.55),transparent_48%),radial-gradient(circle_at_82%_85%,rgba(220,232,240,0.7),transparent_48%)] bg-[#f7f4ed]',
    cardSurface:
      'bg-[#fffdf8] text-[#221d1a] border-[#8bc3db]/50 shadow-[0_18px_40px_rgba(34,29,26,0.08)]',
    accentBg: 'bg-[#154e34] hover:bg-[#0f3b27] text-white',
    accentText: 'text-[#154e34]',
    accentBorder: 'border-[#8bc3db]/55',
    sealBg: 'bg-[#511a39] text-[#fffdf8]',
    sealRing: 'ring-[#8bc3db]/70',
    wrapIcon: '❄️',
    pillBg: 'bg-[#dce8f0]',
    pillText: 'text-[#221d1a]',
  },
};
