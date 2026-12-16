# Draft Assistant — Multi-Set Training & Calibration Pipeline (PremierDraft BO1)

Module d'entraînement, de calibration et d'analyse des patterns de draft sur les **Public Datasets 17Lands** (`PremierDraft` BO1).

## Architecture

1. **`download_public_drafts.py`** — Interroge `/api/public_datasets` de 17Lands (`data.17landscapes.com`), met en cache local (`backend/tmp/draft_training/`) les CSV compressés et en extrait en streaming deux échantillons compacts :
   - **Imitation Top Joueurs** (`user_game_win_rate_bucket >= 0.60`, `user_n_games_bucket >= 50`, **tous bilans `0-3..7-2`** → zéro bruit débutant et zéro biais du survivant des 7-wins).
   - **Outcome Tous Niveaux** (runs terminés `0-3..7-2` pour mesurer l'impact réel des styles *Hard / Balanced / Easy* et comparer Top vs Moyens).
2. **`feature_extractor.py`** — Charge les métadonnées Supabase du set (`card_list`, `card_stats` Global + 10 paires, `synergy_scores`, `archetype_stats`) et calcule un **Soft-Lock probabiliste sur les 10 paires** + **12 features interprétables** normalisées par set.
3. **`train_draft_model.py`** — Entraîne un **Conditional Logit 4 phases** (softmax par booster, gradient analytique L-BFGS-B), exécute une validation croisée stricte **Leave-One-Set-Out**, une **étude d'ablation**, un **plafond non-linéaire (HistGradientBoosting)**, et exporte :
   - `artifacts/draft_model_weights.json` (prêt pour exécution en TypeScript pur dans l'overlay Electron)
   - `artifacts/parity_fixtures.json` (20 picks réels pour vérifier la parité Python ↔ TypeScript)
4. **`evaluate_styles.py`** — Évalue *Hard Way (0.65×)* vs *Balanced (1.0×)* vs *Easy Way (1.45×)* sur les vrais bilans `0-3..7-2` en contrôlant le niveau du joueur et la force des boosters ouverts, et produit les **signatures de draft par set** (socle du futur *Draft Format Blueprint*).
5. **`run_training_pipeline.py`** — Orchestre tout en une commande et génère automatiquement un rapport Markdown reproductible dans `backend/reports/benchmarks/draft_assistant/latest_report.md`.

## Utilisation

```bash
python backend/draft-assistant/run_training_pipeline.py --sets FRA HOB MSH TRK
```

Options utiles :
- `--sets ECL SOS MSH HOB FRA TRK` : choisir la liste de sets
- `--max-top 2000 --max-outcome 2500` : ajuster la taille d'échantillon par set
- `--force-extract` / `--force-ctx` : regénérer le cache local
