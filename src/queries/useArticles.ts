import { useQuery, useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../supabase'
import { queryKeys } from './keys'
import type { Article } from '../types'

// Fetch active sets for the filter dropdown
export function useActiveSets() {
  return useQuery({
    queryKey: ['activeSets'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('sets')
        .select('code, name')
        .eq('active', true)
        .order('start_date', { ascending: false })
      if (error) throw error
      return data || []
    },
  })
}

// Fetch articles with infinite scroll pagination
export function useArticles(setFilter: string) {
  const dateLimit = new Date()
  dateLimit.setDate(dateLimit.getDate() - 15)
  const dateLimitISO = dateLimit.toISOString()

  return useInfiniteQuery({
    queryKey: queryKeys.articles(setFilter),
    queryFn: async ({ pageParam }) => {
      let query = supabase
        .from('press_articles')
        .select('*')
        .order('published_at', { ascending: false })

      if (setFilter !== 'All') {
        query = query.eq('set_tag', setFilter)
      }

      if (pageParam) {
        // Pagination: get articles older than the cursor
        query = query.lt('published_at', pageParam).limit(20)
      } else {
        // Initial load: get recent articles (last 15 days)
        query = query.gte('published_at', dateLimitISO)
      }

      const { data, error } = await query
      if (error) throw error
      return data || []
    },
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage, _allPages, lastPageParam) => {
      if (lastPage.length === 0) return undefined
      // Paginated requests fetch limit(20): fewer than 20 rows means no older articles remain.
      if (lastPageParam !== null && lastPage.length < 20) return undefined
      return lastPage[lastPage.length - 1].published_at
    },
  })
}

// Fetch a single article (for refresh on open)
export function useArticle(articleId: string | number | null) {
  return useQuery({
    queryKey: queryKeys.article(articleId || 0),
    queryFn: async () => {
      if (!articleId) return null
      const { data, error } = await supabase
        .from('press_articles')
        .select('*')
        .eq('id', articleId)
        .single()
      if (error) throw error
      return data as Article
    },
    enabled: !!articleId,
  })
}

// Vote mutation with optimistic update
export function useVoteArticle() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async ({ articleId, voteType }: { articleId: number; voteType: 'yes' | 'meh' | 'no' }) => {
      const column = `votes_${voteType}`
      const { error } = await supabase.rpc('increment_article_vote', {
        row_id: articleId,
        col_name: column,
      })
      if (error) throw error
      return { articleId, voteType }
    },
    onSuccess: (_, { articleId }) => {
      // Invalidate the single article query to get fresh vote counts
      queryClient.invalidateQueries({ queryKey: queryKeys.article(articleId) })
    },
  })
}

// Persistent localStorage cache for Scryfall card name mappings
const SCRYFALL_CACHE_KEY = 'scryfall-card-names-cache'
const SCRYFALL_CACHE_VERSION = 1

interface ScryfallCache {
  version: number
  mappings: Record<string, string>
  timestamps: Record<string, number>
}

const getPersistedCache = (): ScryfallCache => {
  try {
    const cached = localStorage.getItem(SCRYFALL_CACHE_KEY)
    if (cached) {
      const parsed = JSON.parse(cached)
      if (parsed.version === SCRYFALL_CACHE_VERSION) {
        return parsed
      }
    }
  } catch (e) {
    // Ignore parse errors
  }
  return { version: SCRYFALL_CACHE_VERSION, mappings: {}, timestamps: {} }
}

const saveBatchToPersistedCache = (entries: Array<[string, string]>) => {
  if (entries.length === 0) return
  try {
    const cache = getPersistedCache()
    const now = Date.now()
    for (const [approxName, officialName] of entries) {
      const key = approxName.toLowerCase()
      cache.mappings[key] = officialName
      cache.timestamps[key] = now
    }

    // Cleanup old entries (older than 30 days) to prevent unbounded growth
    const thirtyDaysAgo = now - 30 * 24 * 60 * 60 * 1000
    Object.keys(cache.timestamps).forEach(key => {
      if (cache.timestamps[key] < thirtyDaysAgo) {
        delete cache.mappings[key]
        delete cache.timestamps[key]
      }
    })

    localStorage.setItem(SCRYFALL_CACHE_KEY, JSON.stringify(cache))
  } catch {
    // Ignore storage errors
  }
}

// Fetch official card names from Scryfall with persistent caching
export function useScryfallCardNames(cardNames: string[], enabled: boolean) {
  return useQuery({
    queryKey: ['scryfall', cardNames.join(',')],
    queryFn: async ({ signal }) => {
      const mappings: Record<string, string> = {}
      const uncachedNames: string[] = []
      const cache = getPersistedCache()

      // Check persistent cache once
      cardNames.forEach(approxName => {
        const cached = cache.mappings[approxName.toLowerCase()]
        if (cached) {
          mappings[approxName] = cached
        } else {
          uncachedNames.push(approxName)
        }
      })

      // Fetch uncached names in small polite batches to respect Scryfall rate limits
      if (uncachedNames.length > 0) {
        const freshEntries: Array<[string, string]> = []
        const BATCH_SIZE = 4
        for (let i = 0; i < uncachedNames.length; i += BATCH_SIZE) {
          if (signal?.aborted) break
          const batch = uncachedNames.slice(i, i + BATCH_SIZE)
          await Promise.all(
            batch.map(async (approxName) => {
              try {
                const res = await fetch(
                  `https://api.scryfall.com/cards/named?fuzzy=${encodeURIComponent(approxName)}`,
                  { signal }
                )
                if (res.ok) {
                  const data = await res.json()
                  mappings[approxName] = data.name
                  freshEntries.push([approxName, data.name])
                }
              } catch (err) {
                if ((err as Error)?.name !== 'AbortError') {
                  console.error('Scryfall fetch error:', err)
                }
              }
            })
          )
          if (i + BATCH_SIZE < uncachedNames.length) {
            await new Promise((r) => setTimeout(r, 100))
          }
        }
        saveBatchToPersistedCache(freshEntries)
      }

      return mappings
    },
    enabled: enabled && cardNames.length > 0,
    staleTime: 24 * 60 * 60 * 1000, // Cache in React Query for 24h
  })
}
