import { useEffect, useCallback, useRef } from 'react';

interface UrlStateConfig {
  set?: string;
  format?: string;
  tab?: string;
  card?: string;
  deck?: string;
}

const safeDecodeParam = (value: string): string => {
  // Backward-compatible with legacy double-encoded links; never throws on malformed %.
  try {
    const decoded = decodeURIComponent(value);
    return decoded;
  } catch {
    return value;
  }
};

/**
 * Hook to sync app state with URL query parameters
 * Allows sharing links with specific state
 */
export function useUrlState(
  state: UrlStateConfig,
  onStateFromUrl: (state: UrlStateConfig) => void
) {
  const hasHydratedRef = useRef(false);
  const { set, format, tab, card, deck } = state;

  // Read URL params on mount (before first write-back)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const urlState: UrlStateConfig = {};

    const urlSet = params.get('set');
    const urlFormat = params.get('format');
    const urlTab = params.get('tab');
    const urlCard = params.get('card');
    const urlDeck = params.get('deck');

    if (urlSet) urlState.set = urlSet;
    if (urlFormat) urlState.format = urlFormat;
    if (urlTab) urlState.tab = urlTab;
    if (urlCard) urlState.card = safeDecodeParam(urlCard);
    if (urlDeck) urlState.deck = safeDecodeParam(urlDeck);

    if (Object.keys(urlState).length > 0) {
      onStateFromUrl(urlState);
    }
    hasHydratedRef.current = true;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // Only on mount

  // Update URL when state changes (without triggering navigation)
  const updateUrl = useCallback(() => {
    if (!hasHydratedRef.current) return;
    const params = new URLSearchParams();

    if (set) params.set('set', set);
    if (format) params.set('format', format);
    if (tab) params.set('tab', tab);
    if (card) params.set('card', card);
    if (deck) params.set('deck', deck);

    const newUrl = params.toString()
      ? `${window.location.pathname}?${params.toString()}`
      : window.location.pathname;

    if (`${window.location.pathname}${window.location.search}` !== newUrl) {
      window.history.replaceState({}, '', newUrl);
    }
  }, [set, format, tab, card, deck]);

  useEffect(() => {
    updateUrl();
  }, [updateUrl]);

  // Generate shareable URL
  const getShareableUrl = useCallback(() => {
    const params = new URLSearchParams();

    if (set) params.set('set', set);
    if (format) params.set('format', format);
    if (tab) params.set('tab', tab);
    if (card) params.set('card', card);
    if (deck) params.set('deck', deck);

    return `${window.location.origin}${window.location.pathname}?${params.toString()}`;
  }, [set, format, tab, card, deck]);

  return { getShareableUrl };
}
