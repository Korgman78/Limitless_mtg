# Draft Assistant & Draft Formats Blueprints (17Lands Public Dumps)

Pipeline Python unifié basé sur les **public draft datasets 17Lands (Premier Draft BO1)** — tous bilans `0-3` à `7-2` (zéro biais du survivant).

Il alimente deux briques :
1. **Draft Formats Blueprints (App Limitless)** → table Supabase `public.draft_format_blueprints` (comparaison des 3 familles **Top / Middle / Bottom** sur les 4 phases chronologiques d'un draft).
2. **Modèle ML de reco de picks** → poids exportés dans `artifacts/draft_model_weights.json` + rapport `backend/reports/benchmarks/draft_assistant/latest_report.md`.

---

## Comment mettre à jour quand un nouveau data dump 17Lands sort

17Lands publie généralement le public draft dataset d'une extension **2 à 4 semaines après sa sortie** (accessible automatiquement via `https://www.17lands.com/api/public_datasets`).

### Prérequis (avant de lancer le script sur un nouveau set `XYZ`)
1. Le set `XYZ` doit déjà exister dans Supabase (`sets`, `archetype_stats`, `card_stats`). Aucune dépendance aux tags manuels `is_removal` / `is_mana_producer` de `card_list` (le coût de mana hybride est lu depuis `card_list` ou hydraté automatiquement depuis Scryfall).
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
4. Calcule les **4 phases chronologiques** pour les **3 familles** (`Top / Middle / Bottom`) dans les **2 modes** (`Player Level` et `Run Score`), avec parsing exact des pips hybrides `{W/U}`.
5. Fait un `UPSERT` direct dans `public.draft_format_blueprints` → **le nouveau set apparaît immédiatement dans l'app sans redéployer le frontend.**

### Étape 2 (optionnelle) — Ajouter `XYZ` aux sets par défaut & ré-entraîner le modèle ML
- Ajoute `"XYZ"` en tête de `DEFAULT_SETS` dans `backend/draft-assistant/publish_format_blueprints.py` si tu veux qu'il soit inclus dans les recalculs globaux (`publish_format_blueprints.py` sans `--sets`).
- Pour ré-entraîner le modèle ML de picks et régénérer le rapport de benchmark :
```bash
python backend/draft-assistant/run_training_pipeline.py --sets XYZ TRK FRA HOB MSH
```

---

## Architecture des fichiers

| Fichier | Rôle |
|---|---|
| `download_public_drafts.py` | Catalogue 17Lands + téléchargement avec reprise + extraction JSONL.gz compacte |
| `feature_extractor.py` | Chargement contexte Supabase (`card_list`, `card_stats`, `archetype_stats`, `synergy_scores`) + 12 features ML |
| `publish_format_blueprints.py` | Calcul V3 des 3 familles (`bySkill` & `byOutcome`) + `UPSERT` dans `public.draft_format_blueprints` |
| `train_draft_model.py` | Entraînement Conditional Logit 4 phases + validation croisée *Leave-One-Set-Out* |
| `evaluate_styles.py` | Évaluation empirique *Hard Way / Balanced / Easy Way* sur les runs `0-3..7-2` |
| `run_training_pipeline.py` | Orchestrateur ML complet + génération de `backend/reports/benchmarks/draft_assistant/latest_report.md` |
| `sql/draft_format_blueprints.sql` | Schéma SQL de création de la table `public.draft_format_blueprints` |
| `artifacts/draft_format_blueprints.json` | Archive JSON locale du dernier push multi-sets |
| `artifacts/draft_model_weights.json` | Poids 4 phases du modèle ML (prêt pour le futur overlay Electron/TS) |
