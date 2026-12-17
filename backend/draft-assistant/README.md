# Draft Assistant & Draft Formats Blueprints (17Lands Public Dumps)

Pipeline Python unifié basé sur les **public draft datasets 17Lands (Premier Draft BO1)** — tous bilans `0-3` à `7-2` (zéro biais du survivant).

Il alimente deux briques :
1. **Draft Formats Blueprints V4 (App Limitless)** → table Supabase `public.draft_format_blueprints` (comparaison des 3 familles **Top / Middle / Bottom** sur le graphe `Pack 1 Pick Quality vs Pack Mean P1→P10` et 6 indicateurs curés, 100 % couverts sur 10 sets).
2. **Modèle ML de reco de picks V2** (`18 features`, `4 phases`, `tau=3.0`) → poids exportés dans `artifacts/draft_model_weights.json`, 24 fixtures de parité TS dans `artifacts/parity_fixtures.json`, et rapport auto-généré `backend/reports/benchmarks/draft_assistant/latest_report.md`.

---

## Conclusions du modèle ML V2 (30 000 drafts · 6 extensions)

Benchmarké en validation croisée stricte **Leave-One-Set-Out** sur les 6 sets à métadonnées complètes (`ECL, FRA, HOB, MSH, SOS, TRK` — **15 000 drafts Top / 574 998 picks** + **15 000 runs `0-3`→`7-2`**) :

| Métrique (moyenne 6 sets inédits) | V1 (12f, `τ=6.0`) | **V2 (18f, `τ=3.0`)** | Gain |
|---|---:|---:|---:|
| **Top-1 Global** | `50.0%` | **`55.9%`** (`54.4%`–`57.9%`) | **+5.9 pts** |
| **Top-3 Global** | `83.2%` | **`86.7%`** (`85.6%`–`88.3%`) | **+3.5 pts** |
| **Log-Loss (calibration)** | `1.364` | **`1.226`** | **−0.138** |
| **Openers (P1P1–P1P4)** | `37.3%` | **`50.1%`** | **+12.8 pts** |
| **Signaux (P1P5–P1P8)** | `42.1%` | **`49.1%`** | **+7.0 pts** |
| **Pods Pivot (≥3c à P1P6)** | `42.4%` | **`48.6%`** | **+6.2 pts** |
| **Pack 2–3** | `51.3%` | **`56.4%`** | **+5.1 pts** |
| *Plafond non-linéaire GBDT (`TRK`)* | `50.7%` | `55.2%` *(vs V2 `54.6%`)* | **Écart réduit à 0.6 pt** |

### Ce que prouvent les résultats
1. **Proche du plafond informationnel tabulaire** : à **0,6 pt du plafond GBDT** sur set inédit avec seulement **72 poids flottants** (~3 Ko JSON, `< 0,1 ms` en TypeScript pur, 100 % explicable). L’écart résiduel en Top-1 reflète la variance naturelle entre Top humains face à deux cartes proches — le bon pick est dans le **Top-3 86,7 % du temps**.
2. **Preuve sur les résultats réels en match (`0-3` → `7-2`, n=15 000)** : à niveau de joueur (`user_wr`) et qualité de boosters ouverts **strictement contrôlés**, chaque **+1 écart-type d’adhésion aux poids V2 out-of-fold** est associé à **`+2,96 pts` de Win Rate réel** (`±0.18`, `t = +16.6`, positif sur **6 sets sur 6**). Le top 25 % aligné à V2 atteint **61,3 % WR / 19,7 % Trophées** contre **49,9 % WR / 7,2 % Trophées** pour le quartile le plus éloigné.
3. **Plus discipliné qu’un humain Top sur les pièges** : grâce à la rampe `wheel_scarcity` EV-safe (strictement nulle sous `−2,0 pts WR`) qui bloque le biais de raredrafting de l’ALSA brut, le #1 recommandé affiche **`+2,34 pts` WR moyen** en P1P1–8, **passe 99,7 % des rares faibles** (vs ~88 % chez les humains ≥60 % WR) et limite les *Trap Picks* à **2,60 %** (vs `4,4 %` avec l’ALSA brut).
4. **Enseignements stratégiques confirmés par la data** :
   - **Un seul moteur adaptatif Soft-Lock suffit** : sur 15 000 runs, aucun extrême rigide ne bat la courbe apprise (*Hard Way* `−0,13 pts`, *Easy Way* `+0,59 pts ±0,47` vs *Balanced*) — inutile d’imposer 3 moteurs rigides.
   - **Les 3 leviers majeurs** : (a) Soft-Lock couleur + **mana hybride exact** (`tau=3.0`), (b) **rareté de wheel EV-safe** (`wheel_scarcity` + `wheel_x_wr`), et (c) **plancher anti-pièges (`wr_trap`)** + synergie `log1p` / removal / `playables_pressure` en Pack 2–3.
   - **Piège évité dans `PoolState`** : l’équité du siège doit toujours accumuler le WR intrinsèque (`wr_global`) et **jamais** `pair_wr`, sinon un archétype dominant crée une « couleur fantôme » qui écrase les vraies couleurs draftées.
   - **Features élaguées (drop-one ablation = 0 gain)** : `archetype_wr` (forcer un archétype théorique n’aide pas), `creature_need`, `late_signal`, `wr_bomb`, `splash_value`, `oncolor_sq`, et passage à 6 phases (4 phases gagne sur toutes les métriques).
5. **Limites honnêtes à gérer côté overlay** :
   - **Day 0–2 d’une nouvelle extension** : tant que le volume 17Lands (`img_count`) est faible, l’overlay doit afficher un indicateur de confiance / échantillon et lisser les recommandations.
   - **Combos de niche / build-arounds atypiques** : `synergy_scores` capture les paires fréquentes mais ne « lit » pas le texte de carte → l’overlay doit afficher un **Top-3 scoré avec décomposition explicable** (Qualité/Wheel, Fit Siège, Synergie, Courbe/Removal) pour éclairer la décision du joueur.

---

## Étapes suivantes (Feuille de route — Refonte Overlay Electron)

1. **Phase 1 — Moteur d’inférence TypeScript pur + Parité 1:1**
   - Porter `SetContext`, `PoolState` (`tau=3.0`, mana hybride, `color_openness`) et `extract_pack_features` (18 features) en TypeScript pur, consommant `artifacts/draft_model_weights.json`.
   - Valider automatiquement la parité Python ↔ TypeScript à `1e-5` près sur les **24 picks réels** de `artifacts/parity_fixtures.json`.
   - Exposer pour chaque carte du booster : **probabilité softmax**, **rang Top-3**, et **décomposition lisible des contributions** (`Qualité/Wheel`, `Fit Siège`, `Synergie`, `Courbe & Removal`, `Fixing`) + indicateur de confiance sur les petits volumes (Day 0–2).
2. **Phase 2 — Parser de logs MTG Arena temps réel (Mode Draft + Mode Sealed)**
   - Refondre le watcher `Player.log` (Electron background) pour suivre proprement : ouverture de boosters P1–P3, picks effectués, pool en cours, et ouverture de pool Sealed.
   - Synchroniser en direct avec les données Supabase (`card_list`, `card_stats`, `archetype_stats`, `synergy_scores`) avec cache local hors-ligne par set.
3. **Phase 3 — Deckbuilding & Intégration Sealed Optimizer**
   - Connecter le pool drafté (ou Sealed) directement au moteur **Sealed/Deck Optimizer** existant pour proposer instantanément les 2–3 meilleurs builds (courbe, mana base, splash, cut list) dès la fin du Pack 3 ou l’ouverture du pool.
4. **Phase 4 — Compagnon phase de jeu & Analytics post-draft**
   - Tracker de deck en partie (cartes restantes, probas de pioche, outs / removals restants, suivi de l’adversaire).
   - Export automatique du draft vers Limitless MTG (score d’adhésion V2, moments clés / pivots, comparaison aux Draft Formats Blueprints).

---

## Comment mettre à jour quand un nouveau data dump 17Lands sort

17Lands publie généralement le public draft dataset d'une extension **2 à 4 semaines après sa sortie** (accessible automatiquement via `https://www.17lands.com/api/public_datasets`).

### Prérequis (avant de lancer le script sur un nouveau set `XYZ`)
1. Le set `XYZ` doit déjà exister dans Supabase (`sets`, `archetype_stats`, `card_stats`). Pour `publish_format_blueprints.py`, aucune dépendance aux tags manuels `is_removal` / `is_mana_producer` de `card_list` (le coût de mana hybride est lu depuis `card_list` ou hydraté automatiquement depuis Scryfall).
2. Le fichier `.env` à la racine du repo doit contenir `VITE_SUPABASE_URL` et `VITE_SUPABASE_KEY` (ou `SUPABASE_SERVICE_ROLE_KEY` si le RLS est activé sur `draft_format_blueprints`).

### Étape 1 — Publier le nouveau set dans Supabase (1 commande)
Depuis la racine du projet `Limitless_mtg` :

```bash
# Ajouter ou mettre à jour UNIQUEMENT le nouveau set XYZ :
python backend/draft-assistant/publish_format_blueprints.py --sets XYZ
```

*Sur Windows si `python` pointe sur le stub Microsoft Store, utilise le chemin complet de ton binaire Python :*
```powershell
& "C:\Users\RaphaelIBGUI\AppData\Local\Python\bin\python.exe" -u backend/draft-assistant/publish_format_blueprints.py --sets XYZ
```

**Ce que fait automatiquement le script :**
1. Interroge le catalogue officiel 17Lands (`/api/public_datasets`) pour trouver l'URL du fichier `.csv.gz` de `XYZ`.
2. Télécharge et met en cache le dump dans `backend/tmp/draft_training/` (avec reprise HTTP `Range` automatique en cas de coupure réseau).
3. Extrait les échantillons compacts `top_drafts_XYZ.jsonl.gz` (2 500 drafts Top ≥60% WR) et `outcome_drafts_XYZ.jsonl.gz` (2 500 drafts all-skill 0-3 → 7-2).
4. Calcule les **6 métriques curées + courbe P1→P10** pour les **3 familles** (`Top / Middle / Bottom`) dans les **2 modes** (`Player Level` et `Run Score`), avec parsing exact des pips hybrides `{W/U}`.
5. Fait un `UPSERT` direct dans `public.draft_format_blueprints` → **le nouveau set apparaît immédiatement dans l'app sans redéployer le frontend.**

### Étape 2 (optionnelle) — Ajouter `XYZ` aux sets par défaut & ré-entraîner le modèle ML V2
- Ajoute `"XYZ"` en tête de `DEFAULT_SETS` dans `backend/draft-assistant/publish_format_blueprints.py` si tu veux qu'il soit inclus dans les recalculs globaux (`publish_format_blueprints.py` sans `--sets`).
- Pour ré-entraîner le modèle ML V2 (`18 features`, `tau=3.0`) sur les sets à métadonnées complètes (`card_list` + `synergy_scores`) et régénérer les poids + fixtures + rapport :
```bash
python backend/draft-assistant/run_training_pipeline.py --sets XYZ TRK SOS MSH HOB FRA ECL
```

---

## Architecture des fichiers

| Fichier | Rôle |
|---|---|
| `download_public_drafts.py` | Catalogue 17Lands + téléchargement avec reprise + extraction JSONL.gz compacte + mode cache hors-ligne |
| `feature_extractor.py` | Contexte Supabase (`card_list`, `card_cost` hybride, `card_stats`, `archetype_stats`, `synergy_scores`) + 18 features V2 & `table_openness` causale |
| `publish_format_blueprints.py` | Calcul V4 des 3 familles (`bySkill` & `byOutcome`, 6 métriques + courbe P1→P10) + `UPSERT` dans `public.draft_format_blueprints` |
| `train_draft_model.py` | Entraînement Conditional Logit V2 (4 phases, BLAS-vectorisé) + LOSO + garde-fous EV + plafond GBDT |
| `evaluate_styles.py` | Validation Match WR par adhésion au modèle V2 + arbitrage *Hard / Balanced / Easy* sur runs `0-3..7-2` |
| `run_training_pipeline.py` | Orchestrateur ML V2 complet + génération de `backend/reports/benchmarks/draft_assistant/latest_report.md` |
| `sql/draft_format_blueprints.sql` | Schéma SQL de création de la table `public.draft_format_blueprints` |
| `artifacts/draft_format_blueprints.json` | Archive JSON locale V4 (10 sets) |
| `artifacts/draft_model_weights.json` | Poids V2 (4 phases × 18 features, `tau=3.0`) prêts pour le futur overlay Electron/TS |
| `artifacts/parity_fixtures.json` | 24 picks réels (`seat_weights`, `color_openness`, `features`, `probs`) pour tests de parité Python ↔ TypeScript |
