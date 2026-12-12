import { invoke } from '@tauri-apps/api/core'

export type Workspace = { id: string; name: string; description: string }
export type Opened = { root: string; workspace: Workspace }
export type Entry = { path: string; size: number }
export type Document = { text: string; revision: string }
export type Paper = {
  id: string; title: string; authors: string[]; year: number | null; doi: string
  citation_key: string; checksum: string; status: string; page: number
  tags: string[]; collections: string[]; notes: string; bibliographic: Bibliography
}
export type Bibliography = {
  venue: string; publisher: string; volume: string; issue: string; pages: string; url: string
  abstract_text: string; publication_type: string; publication_date: string; language: string
  keywords: string[]; source: string
}
export type Retrieved = Pick<Paper, 'authors' | 'year' | 'doi' | 'bibliographic'> & { title: string | null }
export type Hit = { path: string; snippet: string }
export const call = invoke
export const paperPath = (id: string) => `literature/papers/${id}/original.pdf`
export const paperStatuses = ['Inbox', 'To read', 'Skimming', 'Reading', 'Read', 'To review', 'Reviewed', 'On hold', 'Archived']
export const localDay = (date = new Date()) => date.toLocaleDateString('sv-SE')
export const filename = (path: string) => path.split('/').at(-1) ?? path
