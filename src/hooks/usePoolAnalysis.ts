import { useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../supabase';
import {
  buildPoolPreview,
  parsePoolNames,
  type PoolPreview,
} from '../components/Features/DeckTestPanel/poolExplain';

// supabase.functions.invoke ne met dans error.message que "Edge Function returned
// a non-2xx status code" : le vrai message du backend est dans le corps de la
// Response (error.context).
const readFunctionError = async (error: unknown, fallback: string): Promise<string> => {
  const context = (error as { context?: unknown } | null)?.context;
  if (context instanceof Response) {
    try {
      const body = (await context.clone().json()) as { error?: unknown } | null;
      if (typeof body?.error === 'string' && body.error) return body.error;
    } catch {
      // corps non JSON : on retombe sur le message generique
    }
  }
  return (error as { message?: string } | null)?.message || fallback;
};

// ─── Types ──────────────────────────────────────────────────────────────────
// These types mirror the response shape from sealedOptimizerCore.ts.
// Keep in sync when the API contract changes.

export type PoolCardMeta = {
  cmc: number;
  type: string;
  colors: string | null;
  cost: string | null;
  rarity: string | null;
};

export type ScoreBreakdown = {
  wrScore: number;
  synergyScore: number;
  wrNormalized: number;
  synergyBaseNormalized: number;
  dependencyAxisScale: number;
  dependencyAxisDelta: number;
  synergyNormalized: number;
  qualityScore: number;
  powerWeightedContribution: number;
  synergyWeightedContribution: number;
  consistencyWeightedContribution: number;
  curveWeightedContribution: number;
  consistencyScore: number;
  curveBaseScore: number;
  removalAxisScale: number;
  removalAxisDelta: number;
  curveScore: number;
  skeletonSimilarity: number;
  creatureTarget: number;
  curvePenalty: number;
  curveTopHeavyScale: number;
  curveSkeletonScale: number;
  curveEarlyCreatureScale: number;
  curveCreatureCorridorScale: number;
  curveTopHeavyPenalty: number;
  curveSkeletonPenalty: number;
  curveEarlyCreaturePenalty: number;
  curveCreatureCorridorPenalty: number;
  manaPenalty: number;
  dependencyPenalty: number;
  consistencyAdjustment: number;
  curveAdjustment: number;
  skeletonAdjustment: number;
  creatureAdjustment: number;
  removalAdjustment: number;
  dependencyAdjustment: number;
  totalAdjustment: number;
};

export type BuildExplanation = {
  formatMean: number;
  manaPlan: Array<{ color: string; sources: number; required: number; isSplash: boolean }>;
  cardRoles: Record<string, {
    wr: number;
    bomb: boolean;
    removal: boolean;
    splash: boolean;
    dependency: 'met' | 'unmet' | null;
  }>;
  targetCurve: Record<string, number> | null;
};

export type SealedDeckResult = {
  rank: number;
  score: number;
  archetype: string;
  mainColors: string[];
  splashColor: string | null;
  cards: Array<{ name: string; qty: number }>;
  lands: Array<{ name: string; qty: number }>;
  stats: {
    creatureCount: number;
    removalCount: number;
    avgCmc: number;
    totalCards: number;
    skeletonSimilarity: number;
  };
  scoreBreakdown: ScoreBreakdown;
  // Absent des analyses faites avant le deploiement de l'explicabilite.
  explanation?: BuildExplanation;
};

export type SealedOptimizerResult = {
  setCode: string;
  format: string;
  builds: SealedDeckResult[];
  poolSize: number;
  weightsApplied: {
    power: number;
    consistency: number;
    curve: number;
    synergy: number;
  };
};

export type PoolAnalysisCache = {
  cacheVersion: number;
  result: SealedOptimizerResult;
  metaByName: Record<string, PoolCardMeta>;
  selectedBuildIndex: number;
  selectedTab: 'build' | 'user';
  userDeckBuild: SealedDeckResult | null;
  computeTimeMs: number | null;
};

export type PoolOptimizationProgress = {
  total: number;
  queued: number;
  running: number;
  done: number;
  failed: number;
};

type CardListRow = {
  card_name: string;
  card_cmc: number | null;
  card_type: string | null;
  colors: string | null;
  card_cost?: string | null;
  rarity?: string | null;
};

// 6 : nouveau score (parite multicolore, bonus bomb lineaire) + explication.
// 7 : nouveau score (sorts a 6+ : castabilite, seuil top-heavy 2.5, poids courbe 0.75).
const POOL_ANALYSIS_CACHE_VERSION = 7;
const POOL_ANALYSIS_TIMEOUT_MS = 25_000;
const POOL_ANALYSIS_JOB_POLL_MS = 800;
const POOL_ANALYSIS_JOB_TIMEOUT_MS = 90_000;

const mapMetaRow = (row: CardListRow): PoolCardMeta => ({
  cmc: Number(row.card_cmc ?? 0),
  type: row.card_type || '',
  colors: row.colors || null,
  cost: row.card_cost || null,
  rarity: row.rarity || null,
});

const isSealedFormat = (format: string): boolean =>
  format === 'Sealed' ||
  format === 'ArenaDirect_Sealed' ||
  format === 'ArenaDirectSealed';

async function fetchPoolMetaByName(
  setCode: string,
  names: string[],
): Promise<Record<string, PoolCardMeta>> {
  const byName: Record<string, PoolCardMeta> = {};
  if (!setCode || names.length === 0) return byName;

  const uniqueNames = [...new Set(names)];
  const withCostQuery = await supabase
    .from('card_list')
    .select('card_name,card_cmc,card_type,colors,card_cost,rarity')
    .eq('set_code', setCode)
    .in('card_name', uniqueNames);
  const fallbackQuery = withCostQuery.error
    ? await supabase
        .from('card_list')
        .select('card_name,card_cmc,card_type,colors,rarity')
        .eq('set_code', setCode)
        .in('card_name', uniqueNames)
    : null;

  const rows = withCostQuery.error ? fallbackQuery?.data : withCostQuery.data;
  const error = withCostQuery.error ? fallbackQuery?.error : withCostQuery.error;
  if (error || !rows) return byName;

  for (const row of rows as CardListRow[]) {
    byName[row.card_name] = mapMetaRow(row);
  }

  const missing = uniqueNames.filter((name) => !byName[name]);
  if (missing.length === 0) return byName;

  const hasCardCost = !withCostQuery.error;
  const splitRows = await Promise.all(
    missing.map(async (inputName) => {
      const selectCols = hasCardCost
        ? 'card_name,card_cmc,card_type,colors,card_cost,rarity'
        : 'card_name,card_cmc,card_type,colors,rarity';
      const { data } = await supabase
        .from('card_list')
        .select(selectCols)
        .eq('set_code', setCode)
        .ilike('card_name', `${inputName} //%`)
        .limit(1);
      return {
        inputName,
        row: (data?.[0] as CardListRow | undefined) ?? null,
      };
    }),
  );

  for (const item of splitRows) {
    if (!item.row) continue;
    byName[item.inputName] = mapMetaRow(item.row);
  }

  return byName;
}

interface UsePoolAnalysisProps {
  activeSet: string;
  activeFormat: string;
  onFormatChange?: (format: string) => void;
}

export function usePoolAnalysis({
  activeSet,
  activeFormat,
}: UsePoolAnalysisProps) {
  const canUsePool = isSealedFormat(activeFormat);
  const [analysisFormat, setAnalysisFormat] = useState(
    canUsePool ? activeFormat : 'ArenaDirect_Sealed',
  );
  const [poolImportText, setPoolImportText] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [isAnalyzingPool, setIsAnalyzingPool] = useState(false);
  const [poolOptimizationProgress, setPoolOptimizationProgress] =
    useState<PoolOptimizationProgress | null>(null);
  const [poolPreview, setPoolPreview] = useState<PoolPreview | null>(null);
  const [poolAnalysis, setPoolAnalysis] = useState<PoolAnalysisCache | null>(
    null,
  );
  const [selectedBuildIndex, setSelectedBuildIndex] = useState(0);
  const [selectedTab, setSelectedTab] = useState<'build' | 'user'>('build');
  const [zoomedCardName, setZoomedCardName] = useState<string | null>(null);
  const [showCustomDeckModal, setShowCustomDeckModal] = useState(false);
  const [customDeckText, setCustomDeckText] = useState('');
  const [customDeckError, setCustomDeckError] = useState<string | null>(null);
  const [isAnalyzingCustomDeck, setIsAnalyzingCustomDeck] = useState(false);

  const mountedRef = useRef(true);
  const requestIdRef = useRef(0);
  const customRequestIdRef = useRef(0);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const storageKey = useMemo(
    () => `pool-test-panel:${activeSet}:${analysisFormat}`,
    [activeSet, analysisFormat],
  );

  const persistPoolCache = (key: string, cache: PoolAnalysisCache) => {
    try {
      localStorage.setItem(key, JSON.stringify(cache));
    } catch {
      // Ignore cache write errors.
    }
  };

  useEffect(() => {
    if (!canUsePool) return;
    setAnalysisFormat(activeFormat);
  }, [activeFormat, canUsePool]);

  useEffect(() => {
    requestIdRef.current += 1;
    customRequestIdRef.current += 1;
    setIsAnalyzingPool(false);
    setIsAnalyzingCustomDeck(false);
    setPoolOptimizationProgress(null);
    setPoolPreview(null);
    setImportError(null);
    setCustomDeckError(null);
    setShowCustomDeckModal(false);

    if (!activeSet) {
      setPoolAnalysis(null);
      setSelectedBuildIndex(0);
      setSelectedTab('build');
      return;
    }

    try {
      const raw = localStorage.getItem(storageKey);
      if (!raw) {
        setPoolAnalysis(null);
        setSelectedBuildIndex(0);
        setSelectedTab('build');
        return;
      }
      const parsed = JSON.parse(raw) as PoolAnalysisCache;
      const isCurrent = parsed?.cacheVersion === POOL_ANALYSIS_CACHE_VERSION;
      const matchesScope =
        (!parsed?.result?.setCode || parsed.result.setCode === activeSet) &&
        (!parsed?.result?.format || parsed.result.format === analysisFormat);
      if (!isCurrent || !matchesScope || !parsed?.result?.builds?.length) {
        localStorage.removeItem(storageKey);
        setPoolAnalysis(null);
        setSelectedBuildIndex(0);
        setSelectedTab('build');
        return;
      }
      const hydrated: PoolAnalysisCache = {
        ...parsed,
        selectedTab: parsed.selectedTab === 'user' ? 'user' : 'build',
        userDeckBuild: parsed.userDeckBuild || null,
      };
      setPoolAnalysis(hydrated);
      setSelectedBuildIndex(
        Math.max(0, Math.min(hydrated.selectedBuildIndex ?? 0, hydrated.result.builds.length - 1)),
      );
      setSelectedTab(
        hydrated.selectedTab === 'user' && hydrated.userDeckBuild ? 'user' : 'build',
      );
    } catch {
      setPoolAnalysis(null);
      setSelectedBuildIndex(0);
      setSelectedTab('build');
    }
  }, [storageKey, activeSet, analysisFormat]);

  const clearImportError = () => setImportError(null);

  const cancelPoolAnalysis = () => {
    requestIdRef.current += 1;
    setIsAnalyzingPool(false);
    setPoolOptimizationProgress(null);
    setPoolPreview(null);
  };

  const runPoolAnalysis = async (): Promise<boolean> => {
    setImportError(null);
    if (!activeSet) {
      setImportError('Select a set before analyzing a sealed pool.');
      return false;
    }
    if (!poolImportText.trim()) {
      setImportError('Paste a valid MTGA sealed pool before analyzing.');
      return false;
    }

    const myRequestId = ++requestIdRef.current;
    const targetSet = activeSet;
    const targetFormat = analysisFormat;
    const targetStorageKey = `pool-test-panel:${targetSet}:${targetFormat}`;
    const isStale = () =>
      !mountedRef.current || requestIdRef.current !== myRequestId;

    setIsAnalyzingPool(true);
    setPoolOptimizationProgress(null);
    setPoolPreview(null);

    // Non-blocking pool preview while optimization runs.
    const poolNames = parsePoolNames(poolImportText);
    void fetchPoolMetaByName(targetSet, poolNames.map((c) => c.name))
      .then((meta) => {
        if (!isStale()) setPoolPreview(buildPoolPreview(poolNames, meta));
      })
      .catch(() => {});

    try {
      const submitPromise = supabase.functions.invoke('sealed-optimizer', {
        body: {
          action: 'submit',
          async: true,
          setCode: targetSet,
          format: targetFormat,
          poolText: poolImportText,
        },
      });

      let submitTimerId: ReturnType<typeof setTimeout> | null = null;
      const submitTimeoutPromise = new Promise<never>((_, reject) => {
        submitTimerId = setTimeout(
          () => reject(new Error('Pool analysis submit timed out (25s). Try again.')),
          POOL_ANALYSIS_TIMEOUT_MS,
        );
      });

      const { data: submitData, error: submitError } = await Promise.race([submitPromise, submitTimeoutPromise]).finally(() => {
        if (submitTimerId != null) clearTimeout(submitTimerId);
      });

      if (isStale()) return false;

      if (submitError) {
        const msg = await readFunctionError(submitError, 'Pool analysis submit failed.');
        if (msg.toLowerCase().includes('sealed_optimizer_jobs')) {
          throw new Error(
            'Supabase setup missing: table `sealed_optimizer_jobs` is required for async pool optimization. Run the SQL provided by the backend.',
          );
        }
        throw new Error(msg);
      }

      // Backward-compat: if backend returns sync shape directly.
      let data = submitData as
        | {
            result?: SealedOptimizerResult;
            computeTimeMs?: number;
            jobId?: string;
            status?: string;
            error?: unknown;
            progress?: PoolOptimizationProgress;
          }
        | null;

      if (!data?.result?.builds?.length) {
        const jobId = data?.jobId;
        if (!jobId) {
          throw new Error('Pool analysis failed (missing job id).');
        }
        if (data?.progress) {
          setPoolOptimizationProgress(data.progress);
        }

        const startedAt = Date.now();
        // Poll job status until done/failed/timeout.
        while (!isStale()) {
          if (Date.now() - startedAt > POOL_ANALYSIS_JOB_TIMEOUT_MS) {
            throw new Error('Pool analysis timed out while optimizing (90s). Try again.');
          }
          await new Promise((resolve) => setTimeout(resolve, POOL_ANALYSIS_JOB_POLL_MS));
          if (isStale()) return false;

          const { data: statusData, error: statusError } = await supabase.functions.invoke('sealed-optimizer', {
            body: {
              action: 'status',
              jobId,
            },
          });

          if (isStale()) return false;

          if (statusError) {
            throw new Error(await readFunctionError(statusError, 'Pool analysis polling failed.'));
          }

          const statusPayload = (statusData as
            | { status?: string; progress?: PoolOptimizationProgress; error?: { message?: string } | null }
            | null);
          if (statusPayload?.progress) {
            setPoolOptimizationProgress(statusPayload.progress);
          }
          const status = String(statusPayload?.status || '');
          if (status === 'done') {
            data = statusData as { result?: SealedOptimizerResult; computeTimeMs?: number };
            break;
          }
          if (status === 'failed') {
            const errObj = statusPayload?.error;
            throw new Error(errObj?.message || 'Pool optimization job failed.');
          }
        }
      }

      if (isStale()) return false;

      if (!data?.result?.builds?.length) {
        throw new Error('Pool analysis failed.');
      }

      const result = data.result as SealedOptimizerResult;
      const computeTimeMs: number | null =
        typeof data.computeTimeMs === 'number' ? data.computeTimeMs : null;

      const allNames = [
        ...new Set(
          result.builds.flatMap((build) => [
            ...build.cards.map((card) => card.name),
            ...build.lands.map((land) => land.name),
          ]),
        ),
      ];
      const metaByName = await fetchPoolMetaByName(targetSet, allNames);

      if (isStale()) return false;

      const cache: PoolAnalysisCache = {
        cacheVersion: POOL_ANALYSIS_CACHE_VERSION,
        result,
        metaByName,
        selectedBuildIndex: 0,
        selectedTab: 'build',
        userDeckBuild: null,
        computeTimeMs,
      };

      setPoolAnalysis(cache);
      setSelectedBuildIndex(0);
      setSelectedTab('build');
      setPoolOptimizationProgress(null);
      persistPoolCache(targetStorageKey, cache);
      return true;
    } catch (err) {
      if (!isStale()) {
        const message =
          err instanceof Error
            ? err.message
            : 'Pool analysis failed. Try again.';
        setImportError(message);
        setPoolOptimizationProgress(null);
      }
      return false;
    } finally {
      if (!isStale()) {
        setIsAnalyzingPool(false);
      }
    }
  };

  const changeBuild = (index: number) => {
    if (!poolAnalysis) return;
    const safe = Math.max(0, Math.min(index, poolAnalysis.result.builds.length - 1));
    setSelectedBuildIndex(safe);
    setSelectedTab('build');
    persistPoolCache(storageKey, {
      ...poolAnalysis,
      selectedBuildIndex: safe,
      selectedTab: 'build',
    });
  };

  const openBuildArchetype = (onMatchedArchetype: (archetypeName: string, format: string, isAlternative: boolean) => void) => {
    if (!poolAnalysis) return;
    const build =
      selectedTab === 'user' && poolAnalysis.userDeckBuild
        ? poolAnalysis.userDeckBuild
        : poolAnalysis.result.builds[selectedBuildIndex];
    if (!build) return;
    const archetype = build.mainColors.join('');
    const targetFormat = poolAnalysis.result.format || analysisFormat;
    onMatchedArchetype(archetype, targetFormat, false);
  };

  const openCustomDeckModal = (prefillText?: string) => {
    if (!poolAnalysis) return;
    setCustomDeckError(null);
    setCustomDeckText(prefillText ?? '');
    setShowCustomDeckModal(true);
  };

  const selectUserDeckTab = () => {
    if (!poolAnalysis?.userDeckBuild) return;
    setSelectedTab('user');
    persistPoolCache(storageKey, {
      ...poolAnalysis,
      selectedBuildIndex,
      selectedTab: 'user',
    });
  };

  const runCustomDeckScore = async () => {
    if (!poolAnalysis) return;
    setCustomDeckError(null);
    if (!customDeckText.trim()) {
      setCustomDeckError('Paste a valid decklist before testing.');
      return;
    }

    const myCustomId = ++customRequestIdRef.current;
    const targetSet = activeSet;
    const targetFormat = poolAnalysis.result.format || analysisFormat;
    const targetStorageKey = storageKey;
    const basePoolAnalysis = poolAnalysis;
    const isStale = () =>
      !mountedRef.current || customRequestIdRef.current !== myCustomId;

    setIsAnalyzingCustomDeck(true);
    try {
      const { data, error } = await supabase.functions.invoke('sealed-optimizer', {
        body: {
          action: 'score_custom_deck',
          setCode: targetSet,
          format: targetFormat,
          deckText: customDeckText,
          scoreWeights: basePoolAnalysis.result.weightsApplied,
        },
      });
      if (isStale()) return;

      if (error) {
        throw new Error(await readFunctionError(error, 'Custom deck scoring failed.'));
      }

      const payload = data as
        | {
            build?: SealedDeckResult;
            metaByName?: Record<string, PoolCardMeta>;
          }
        | null;
      if (!payload?.build) {
        throw new Error('Custom deck scoring failed (no build returned).');
      }

      const mergedMeta: Record<string, PoolCardMeta> = {
        ...basePoolAnalysis.metaByName,
        ...(payload.metaByName || {}),
      };

      const updated: PoolAnalysisCache = {
        ...basePoolAnalysis,
        metaByName: mergedMeta,
        userDeckBuild: payload.build,
        selectedBuildIndex,
        selectedTab: 'user',
      };

      setPoolAnalysis(updated);
      setSelectedTab('user');
      setShowCustomDeckModal(false);
      setCustomDeckText('');
      persistPoolCache(targetStorageKey, updated);
    } catch (err) {
      if (!isStale()) {
        setCustomDeckError(
          err instanceof Error ? err.message : 'Custom deck scoring failed.',
        );
      }
    } finally {
      if (!isStale()) {
        setIsAnalyzingCustomDeck(false);
      }
    }
  };

  return {
    canUsePool,
    analysisFormat,
    setAnalysisFormat,
    poolImportText,
    setPoolImportText,
    importError,
    clearImportError,
    isAnalyzingPool,
    poolOptimizationProgress,
    poolPreview,
    poolAnalysis,
    selectedBuildIndex,
    selectedTab,
    zoomedCardName,
    setZoomedCardName,
    showCustomDeckModal,
    setShowCustomDeckModal,
    customDeckText,
    setCustomDeckText,
    customDeckError,
    isAnalyzingCustomDeck,
    runPoolAnalysis,
    cancelPoolAnalysis,
    openCustomDeckModal,
    runCustomDeckScore,
    selectUserDeckTab,
    changeBuild,
    openBuildArchetype,
  };
}
