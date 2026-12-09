import { useQuery } from '@tanstack/react-query'
import { supabase } from '../supabase'
import { queryKeys } from './keys'
import { registerCardImages } from '../utils/helpers'

/**
 * Charge les URLs CDN directes (card_list.image_url) pour le set actif et les
 * enregistre dans le registre lu par getCardImage. Une seule requete legere par
 * set (name + url), cachee 30min. Les cartes sans image_url (ou hors-set)
 * retombent sur le fallback API de getCardImage.
 *
 * A monter haut dans l'arbre (App) : quand les donnees arrivent, le re-render
 * fait basculer les <img> du fallback API vers le CDN direct.
 */
export interface SetCardMeta {
  cardName: string
  cmc: number | null
  cardType: string
  isRemoval: boolean
  isManaProducer: boolean
  producedColours: string
  dependencyTags: string[]
  dependencyMinSupport: number | null
  supportTags: string[]
  tokenSupportTags: string[]
}

export interface SetCardCatalog {
  imageCount: number
  cmcByName: Record<string, number>
  metaByName: Record<string, SetCardMeta>
}

export function useCardImages(activeSet: string) {
  return useQuery({
    queryKey: queryKeys.cardImages(activeSet),
    queryFn: async (): Promise<SetCardCatalog> => {
      const { data, error } = await supabase
        .from('card_list')
        .select('card_name, image_url, card_cmc, card_type, is_removal, is_mana_producer, produced_colours, dependency_tags, dependency_min_support, support_tags, token_support_tags')
        .eq('set_code', activeSet)

      if (error) throw error

      const entries: Record<string, string> = {}
      const cmcByName: Record<string, number> = {}
      const metaByName: Record<string, SetCardMeta> = {}
      for (const row of data ?? []) {
        if (!row.card_name) continue
        const fullName: string = row.card_name
        const frontName = fullName.includes(' // ') ? fullName.split(' // ')[0].trim() : null

        if (row.image_url) {
          entries[fullName] = row.image_url
          if (frontName && !entries[frontName]) entries[frontName] = row.image_url
        }

        const cmc = row.card_cmc != null && Number.isFinite(Number(row.card_cmc))
          ? Math.round(Number(row.card_cmc))
          : null
        if (cmc !== null) {
          cmcByName[fullName] = cmc
          if (frontName && cmcByName[frontName] == null) cmcByName[frontName] = cmc
        }

        const meta: SetCardMeta = {
          cardName: fullName,
          cmc,
          cardType: String(row.card_type ?? ''),
          isRemoval: Boolean(row.is_removal),
          isManaProducer: Boolean(row.is_mana_producer),
          producedColours: String(row.produced_colours ?? ''),
          dependencyTags: Array.isArray(row.dependency_tags)
            ? row.dependency_tags.map((t: unknown) => String(t).toLowerCase().trim()).filter(Boolean)
            : [],
          dependencyMinSupport: row.dependency_min_support != null && Number.isFinite(Number(row.dependency_min_support))
            ? Number(row.dependency_min_support)
            : null,
          supportTags: Array.isArray(row.support_tags)
            ? row.support_tags.map((t: unknown) => String(t).toLowerCase().trim()).filter(Boolean)
            : [],
          tokenSupportTags: Array.isArray(row.token_support_tags)
            ? row.token_support_tags.map((t: unknown) => String(t).toLowerCase().trim()).filter(Boolean)
            : [],
        }
        metaByName[fullName] = meta
        if (frontName && !metaByName[frontName]) metaByName[frontName] = meta
      }
      registerCardImages(entries)
      return { imageCount: Object.keys(entries).length, cmcByName, metaByName }
    },
    enabled: !!activeSet,
    staleTime: 30 * 60_000,
    gcTime: 60 * 60_000,
  })
}
