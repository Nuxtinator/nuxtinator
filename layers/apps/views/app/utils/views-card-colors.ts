// The colors a tab's card color rules can give, each tuned for light and
// dark mode: a tinted card with a border on boards, a tinted row in lists
// and tables, a stronger chip on calendars. Class names are written out in
// full so Tailwind generates them.
export const VIEWS_CARD_COLORS = ['red', 'orange', 'amber', 'green', 'teal', 'blue', 'indigo', 'purple', 'pink', 'gray'] as const
export type ViewsCardColor = typeof VIEWS_CARD_COLORS[number]

export interface ViewsCardColorStyle {
  label: string
  dot: string
  card: string
  row: string
  chip: string
}

export const VIEWS_CARD_COLOR_STYLES: Record<ViewsCardColor, ViewsCardColorStyle> = {
  red: {
    label: 'Red',
    dot: 'bg-red-500',
    card: 'bg-red-500/10 dark:bg-red-500/15 border-red-500/45 hover:border-red-500/75',
    row: 'bg-red-500/10 dark:bg-red-500/15 hover:bg-red-500/15 dark:hover:bg-red-500/20',
    chip: 'bg-red-500/25 hover:bg-red-500/35'
  },
  orange: {
    label: 'Orange',
    dot: 'bg-orange-500',
    card: 'bg-orange-500/10 dark:bg-orange-500/15 border-orange-500/45 hover:border-orange-500/75',
    row: 'bg-orange-500/10 dark:bg-orange-500/15 hover:bg-orange-500/15 dark:hover:bg-orange-500/20',
    chip: 'bg-orange-500/25 hover:bg-orange-500/35'
  },
  amber: {
    label: 'Amber',
    dot: 'bg-amber-400',
    card: 'bg-amber-400/15 dark:bg-amber-400/15 border-amber-500/50 hover:border-amber-500/80',
    row: 'bg-amber-400/15 dark:bg-amber-400/15 hover:bg-amber-400/20 dark:hover:bg-amber-400/20',
    chip: 'bg-amber-400/30 hover:bg-amber-400/40'
  },
  green: {
    label: 'Green',
    dot: 'bg-green-500',
    card: 'bg-green-500/10 dark:bg-green-500/15 border-green-500/45 hover:border-green-500/75',
    row: 'bg-green-500/10 dark:bg-green-500/15 hover:bg-green-500/15 dark:hover:bg-green-500/20',
    chip: 'bg-green-500/25 hover:bg-green-500/35'
  },
  teal: {
    label: 'Teal',
    dot: 'bg-teal-500',
    card: 'bg-teal-500/10 dark:bg-teal-500/15 border-teal-500/45 hover:border-teal-500/75',
    row: 'bg-teal-500/10 dark:bg-teal-500/15 hover:bg-teal-500/15 dark:hover:bg-teal-500/20',
    chip: 'bg-teal-500/25 hover:bg-teal-500/35'
  },
  blue: {
    label: 'Blue',
    dot: 'bg-blue-500',
    card: 'bg-blue-500/10 dark:bg-blue-500/15 border-blue-500/45 hover:border-blue-500/75',
    row: 'bg-blue-500/10 dark:bg-blue-500/15 hover:bg-blue-500/15 dark:hover:bg-blue-500/20',
    chip: 'bg-blue-500/25 hover:bg-blue-500/35'
  },
  indigo: {
    label: 'Indigo',
    dot: 'bg-indigo-500',
    card: 'bg-indigo-500/10 dark:bg-indigo-500/20 border-indigo-500/45 hover:border-indigo-500/75',
    row: 'bg-indigo-500/10 dark:bg-indigo-500/20 hover:bg-indigo-500/15 dark:hover:bg-indigo-500/25',
    chip: 'bg-indigo-500/25 hover:bg-indigo-500/35'
  },
  purple: {
    label: 'Purple',
    dot: 'bg-purple-500',
    card: 'bg-purple-500/10 dark:bg-purple-500/15 border-purple-500/45 hover:border-purple-500/75',
    row: 'bg-purple-500/10 dark:bg-purple-500/15 hover:bg-purple-500/15 dark:hover:bg-purple-500/20',
    chip: 'bg-purple-500/25 hover:bg-purple-500/35'
  },
  pink: {
    label: 'Pink',
    dot: 'bg-pink-500',
    card: 'bg-pink-500/10 dark:bg-pink-500/15 border-pink-500/45 hover:border-pink-500/75',
    row: 'bg-pink-500/10 dark:bg-pink-500/15 hover:bg-pink-500/15 dark:hover:bg-pink-500/20',
    chip: 'bg-pink-500/25 hover:bg-pink-500/35'
  },
  gray: {
    label: 'Gray',
    dot: 'bg-gray-500',
    card: 'bg-gray-500/10 dark:bg-gray-400/15 border-gray-500/45 hover:border-gray-500/75',
    row: 'bg-gray-500/10 dark:bg-gray-400/15 hover:bg-gray-500/15 dark:hover:bg-gray-400/20',
    chip: 'bg-gray-500/25 hover:bg-gray-500/35'
  }
}

export function viewsCardColorStyle(color: string | null | undefined): ViewsCardColorStyle | null {
  return color && color in VIEWS_CARD_COLOR_STYLES ? VIEWS_CARD_COLOR_STYLES[color as ViewsCardColor] : null
}
