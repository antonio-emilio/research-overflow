import { call, type Paper } from './api'

export const palette = {
  yellow: { name: 'Yellow', defaultLabel: 'Possible reference', fill: '#efbc24' },
  purple: { name: 'Purple', defaultLabel: 'Question', fill: '#a262d8' },
  green: { name: 'Green', defaultLabel: 'Methodology', fill: '#43af66' },
  blue: { name: 'Blue', defaultLabel: 'Technical concept', fill: '#43a6e3' },
  orange: { name: 'Orange', defaultLabel: 'Limitation', fill: '#e68236' },
  red: { name: 'Red', defaultLabel: 'Check this claim', fill: '#e25d62' },
}

export type HighlightColor = keyof typeof palette
export type ReadingPreferences = { colors: Partial<Record<HighlightColor, string>>; folders: string[] }
type PreferenceDocument = [ReadingPreferences, string | null]
export const colorKeys = Object.keys(palette) as HighlightColor[]
export const colorLabel = (preferences: ReadingPreferences, color: HighlightColor) => preferences.colors[color] ?? palette[color].defaultLabel
export const emptyReading: ReadingPreferences = { colors: {}, folders: [] }

export async function updateReading(update: (preferences: ReadingPreferences) => ReadingPreferences) {
  const [previous, revision] = await call<PreferenceDocument>('reading_preferences')
  const preferences = update(previous)
  await call('save_reading_preferences', { preferences, revision })
  return preferences
}

export async function updatePaper(id: string, update: (paper: Paper) => Paper) {
  const [previous, revision] = await call<[Paper, string]>('paper_document', { id })
  const paper = update(previous)
  await call('save_paper', { paper, revision })
  return paper
}
