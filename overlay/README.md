# Limitless MTG Overlay (V2)

Assistant live Electron pour **MTG Arena Limited** (Premier / Quick / Trad Draft, Sealed & Phase de Jeu), propulsé par le **modèle ML V2** (`18 features`, `4 phases`, `tau=3.0`, parité 1:1 Python ↔ TypeScript vérifiée à `< 1e-4` sur 24 picks réels).

## Lancement rapide sur PC MTG Arena

1. Assure-toi d’avoir le fichier `.env` à la racine de `Limitless_mtg` (`VITE_SUPABASE_URL` et `VITE_SUPABASE_KEY`) — l’overlay le lit automatiquement.
2. Double-clique sur `overlay.bat` à la racine du repo (ou en ligne de commande) :
   ```bash
   cd overlay
   npm install
   npm start
   ```
3. Dans MTG Arena, vérifie que **Detailed Logs (Plugin Support)** est activé (*Options → Account → Detailed Logs*). L’overlay surveille automatiquement `%USERPROFILE%\AppData\LocalLow\Wizards Of The Coast\MTGA\Player.log`.

## Les 4 modes automatiques

1. **Draft (`DRAFTING`)** : Soft-Lock temps réel sur les 10 paires (`tau=3.0`), classement V2 avec probabilités softmax, décomposition explicable au clic (*Qualité & Wheel*, *Fit Siège*, *Synergie Pool*, *Courbe / Removal*, *Fixing*), détection des **Wheels** (`P1P9–14`), et alerte confiance Day 0–2.
2. **Deck / Sealed (`DECKBUILDING`)** : détecte la fin du P3P14 ou un pool Sealed (`EventGetCoursesV2`), calcule immédiatement les **Top 3 builds** (local instantané + bouton *Serveur* vers l’Edge Function `sealed-optimizer`), affiche le **Diff Live vs Arena** (*À ajouter / Cuts*) et la copie MTGA en 1 clic.
3. **Match (`IN_MATCH`)** : décompte exact de ta bibliothèque + probabilités hypergéométriques (`Land %`, `Removal %`, `Bombes %`, `% prochain tour`), suivi des cartes révélées adverses et **Radar Éphémères & Combat Tricks** filtré sur le mana dégagé de l’adversaire.
4. **Bilan (`POST_RUN`)** : score d’adhésion V2 (`/100`), accord Top-1 / Top-3 et **Top 5 des picks divergents** pour débriefer ton draft.

## Raccourcis clavier & tests

- **`Alt + L`** : afficher / masquer instantanément l’overlay.
- **`Alt + T`** : activer / désactiver le mode *click-through* (laisse passer les clics vers Arena).
- **Bouton `Démo`** : lance un scénario interactif complet (Draft P1P5 → Wheel P1P9 → Sealed/Deck → Match Tour 4 + Radar Tricks → Bilan) sans avoir besoin d’Arena.
- **Bouton dossier** : rejoue n’importe quel fichier `Player.log` archivé.

### Vérifications développeur
```bash
cd overlay
npm run typecheck      # TypeScript renderer + Electron main
npm run test:parity    # Parité 1:1 Python <-> TS sur 24 fixtures réelles
npm run test:replay    # Test end-to-end des 4 modes sur flux Player.log
npm run build          # Compile Electron + bundle Vite
```
