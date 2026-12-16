# Draft Assistant — Rapport d'Entraînement & Tendances Premier Draft (BO1)

> Généré automatiquement le **2026-12-16 13:41 UTC** en **184.5s** · Sets : **FRA, HOB, MSH, TRK** · Imitation Top (≥60% WR, tous bilans) : **7,200 drafts / 280,799 picks** · Évaluation Outcome (0-3..7-2) : **8,800 drafts**

---

## 1. Synthèse exécutive (Les 4 grands enseignements)

1. **Généralisation Cross-Set validée (Leave-One-Set-Out)** : sur des extensions **jamais vues à l'entraînement**, le modèle paramétrique 4 phases atteint **50.3 % en Top-1** et **83.5 % en Top-3** (vs **35.1 %** pour le WR global seul sur `TRK`, soit **+14.4 pts** de précision gagnés). Le plafond non-linéaire (GBDT) sur `TRK` est à **50.7 %** (écart : `+1.2 pts`).
2. **Quand les Top joueurs verrouillent leurs couleurs (en équivalent GIH WR)** : en **P1P1–P1P4**, rester dans ses couleurs pèse **+6.5 pts WR** (le WR brut et la flexibilité dominent) ; dès **P1P5–P1P10**, un siège solide pèse **+11.9 pts WR** ; en **P2–P3**, rester on-color vaut **+15.6 pts WR**.
3. **Ce qui pèse vraiment en plus du WR et des couleurs** : en **P1P5–P1P10**, un **signal tardif** (+2 picks après ALSA) vaut **+0.7 pts WR** ; la **synergie de pool** (`lift_score = 1.5`) vaut **+1.6 pts WR** en P1P11–P2P6 ; un **terrain/fixer on-color** vaut **-0.3 pts WR** en P1P11–P2P6 ; le **besoin de courbe / removal** monte nettement en Pack 2–3 (**+0.9 pts WR** courbe, **+3.9 pts WR** 1er removal).
4. **Verdict empirique Hard Way vs Balanced vs Easy Way** : **La courbe adaptative apprise (*Balanced / Soft-Lock*) fait au moins aussi bien ou mieux** que les deux extrêmes (*Hard Way* `-1.78 pts` ±0.70, *Easy Way* `-1.21 pts` ±0.63 à niveau de joueur et qualité de boosters contrôlés) : pas besoin de 3 moteurs rigides, un seul cœur adaptatif suffit.

---

## 2. Courbe d'engagement & Poids appris par phase

Chaque poids ci-dessous est appris par *Conditional Logit* (softmax par booster) sur l'ensemble des sets (Top joueurs ≥60% WR, tous bilans 0-3 à 7-2). Pour lire intuitivement l'échelle : `wr_global` et `wr_in_seat` sont exprimés par tranche de **5 pts de GIH WR**.

| Feature | P1P1-P1P4 | P1P5-P1P10 | P1P11-P2P6 | P2P7-P3P14 | Lecture métier |
|---|---:|---:|---:|---:|---|
| **wr_global** | `+0.63` | `+0.35` | `+0.40` | `+0.31` | Qualité brute de la carte (+1 = +5 pts GIH WR) |
| **wr_in_seat** | `+1.18` | `+0.90` | `+0.97` | `+0.81` | Qualité spécifique dans nos paires plausibles |
| **on_color_fit** | `+1.85` | `+1.97` | `+1.96` | `+1.96` | Compatibilité couleur avec le Soft-Lock actuel |
| **equity_match** | `+1.42` | `+1.56` | `+1.65` | `+1.71` | Force du verrouillage proportionnelle à la qualité du pool |
| **is_gold** | `+1.21` | `+1.33` | `+1.43` | `+1.51` | Sort multicolore (2+ couleurs) — coût d'engagement vs mono |
| **is_land** | `-0.45` | `-0.20` | `-0.22` | `-0.09` | Terrain (sépare les terrains des sorts colorés) |
| **is_fixing** | `-0.24` | `+0.04` | `+0.13` | `+0.33` | Bonus fixing (dual / chercheur de terrain compatible siège) |
| **synergy_pool** | `+0.83` | `+0.92` | `+0.87` | `+0.77` | Lift moyen avec les cartes compatibles déjà draftées |
| **curve_need** | `+0.16` | `+0.19` | `+0.21` | `+0.20` | Déficit de courbe vs squelette cible (surtout P2–P3) |
| **creature_need** | `+0.09` | `+0.11` | `+0.11` | `+0.07` | Équilibre créatures / sorts en milieu-fin de draft |
| **removal_need** | `+0.43` | `+0.55` | `+0.72` | `+0.87` | Prime removal à rendement décroissant |
| **late_signal** | `+0.35` | `+0.25` | `+0.08` | `+0.06` | Carte forte vue nettement après son ALSA (P1–P2) |

## 3. Validation croisée stricte *Leave-One-Set-Out* (Zéro fuite)

Pour chaque ligne, le modèle est entraîné uniquement sur les **autres sets** et évalué à l'aveugle sur le set affiché. Cela mesure sa vraie performance **dès la sortie d'une nouvelle extension**.

| Set testé à l'aveugle | Drafts | Picks | Global Top-1 | Global Top-3 | Openers (P1P1–4) | Signaux (P1P5–8) | Pods Pivot (≥3c P1P6) | Pack 2–3 Top-1 | Log-Loss |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **FRA** | 1,800 | 70,199 | **48.6%** | 82.6% | 33.0% | 41.4% | 42.1% | 50.3% | 1.386 |
| **HOB** | 1,800 | 70,200 | **54.0%** | 86.7% | 42.5% | 46.7% | 46.1% | 55.4% | 1.271 |
| **MSH** | 1,800 | 70,200 | **49.0%** | 82.3% | 39.2% | 41.6% | 41.4% | 50.1% | 1.384 |
| **TRK** | 1,800 | 70,200 | **49.5%** | 82.3% | 40.1% | 41.1% | 40.4% | 50.4% | 1.386 |
| **Moyenne Cross-Set** | **7,200** | **280,799** | **50.3%** | **83.5%** | — | **42.7%** | **42.5%** | **51.5%** | — |

## 4. Étude d'ablation & Plafond non-linéaire (test à l'aveugle sur `TRK`)

Vérification que chaque brique de features apporte un gain réel (règle anti-usine à gaz) :

| Étape du modèle | Features | Top-1 Global | Top-3 Global | Signaux P1P5–8 | Pods Pivot | Pack 2–3 | Log-Loss |
|---|---:|---:|---:|---:|---:|---:|---:|
| 0. Raw GIH WR only | 1 | **35.1%** | 70.7% | 31.4% | 33.6% | 33.5% | 1.742 |
| 1. + Seat WR & Soft-Lock | 4 | **47.7%** | 80.5% | 38.2% | 37.8% | 48.9% | 1.448 |
| 2. + Gold, Land & Fixing | 7 | **48.6%** | 81.6% | 39.2% | 38.4% | 49.7% | 1.409 |
| 3. + Pool Synergy (lift) | 8 | **48.8%** | 81.9% | 39.6% | 38.8% | 49.8% | 1.400 |
| 4. + Curve, Creature & Removal | 11 | **49.4%** | 82.2% | 40.3% | 39.5% | 50.4% | 1.387 |
| 5. Full Model (+ Late Signal) | 12 | **49.5%** | 82.3% | 41.1% | 40.4% | 50.4% | 1.386 |
| *Plafond HistGradientBoosting (non-linéaire)* | 13 | **50.7%** | 83.7% | — | — | — | — |

## 5. Arbitrage empirique : *Hard Way* vs *Balanced* vs *Easy Way*

Sur les bilans réels (`0-3` → `7-2`, tous niveaux de joueurs), on compare le **Win Rate ajusté** (régression contrôlant le niveau global du joueur `user_game_win_rate_bucket` ET la force moyenne des 3 boosters ouverts) selon deux lectures complémentaires : l'alignement au modèle décalé (`0.65×` / `1.0×` / `1.45×`) et le nombre de couleurs explorées à P1P6.

### A. Alignement sur la courbe d'engagement (P1P5–P1P10, tous sets agrégés)

| Style de draft | Part des drafts | WR brut | Taux Trophée (7-X) | **Écart WR ajusté vs Balanced** |
|---|---:|---:|---:|---:|
| Hard Way (Stay Open 0.65×) | 28.5% (2,507) | 56.33% | 13.6% | **-1.78 pts** (±0.70) |
| Balanced (Courbe apprise 1.0×) | 19.1% (1,679) | 57.16% | 13.8% | Réf. (0.00 pts) |
| Easy Way (Commit Fast 1.45×) | 52.4% (4,614) | 55.47% | 12.8% | **-1.21 pts** (±0.63) |

### B. Comportement observé à P1P6 (Nombre de couleurs touchées)

| Couleurs touchées à P1P6 | Part des drafts | WR brut | Taux Trophée (7-X) | **Écart WR ajusté vs 3 couleurs** |
|---|---:|---:|---:|---:|
| 4–5 couleurs (Très ouvert / Hard) | 15.9% (1,400) | 55.53% | 12.0% | **-0.96 pts** (±0.68) |
| 3 couleurs (1 ancre + 2 candidates) | 42.1% (3,706) | 56.44% | 13.8% | Réf. (0.00 pts) |
| 1–2 couleurs (Verrouillage rapide) | 42.0% (3,694) | 55.83% | 13.2% | **+0.08 pts** (±0.51) |

## 6. Signatures par set (*Futur Draft Format Blueprint*) & Top vs Joueurs Moyens

Mesuré sur **tous les runs (`0-3` → `7-2`)** des Top joueurs (≥60% WR) — sans biais du survivant des trophées seuls :

| Set | Jouent P1P1 | P1P1 R/M vs C/U | Couleurs P1P4 | Couleurs P1P6 | Taux Pivot | Taux Splash | Fixers/draft | Prise Signal Tardif |
|---|---:|---|---:|---:|---:|---:|---:|---:|
| **FRA** (n=537) | **79.0%** | 82% / 75% | 2.51 | 2.88 | 12.8% | 61.3% | 3.63 | 43.7% |
| **HOB** (n=627) | **79.6%** | 81% / 77% | 2.37 | 2.64 | 10.5% | 31.9% | 2.93 | 39.4% |
| **MSH** (n=653) | **83.5%** | 84% / 82% | 2.45 | 2.80 | 8.1% | 42.3% | 3.55 | 45.0% |
| **TRK** (n=777) | **84.7%** | 84% / 85% | 2.42 | 2.75 | 10.0% | 48.0% | 5.16 | 46.3% |

### Ce qui distingue concrètement les Top joueurs (≥60% WR) des joueurs moyens (<55% WR)

| Comportement de draft (moyenne multi-sets) | Top joueurs (≥60% WR) | Joueurs moyens (<55% WR) | Écart |
|---|---:|---:|---:|
| Jouent leur P1P1 dans le deck final | **81.7%** | 82.2% | `-0.5%` |
| Couleurs explorées à P1P4 | **2.44** | 2.40 | `+0.04` |
| Couleurs explorées à P1P6 | **2.77** | 2.71 | `+0.05` |
| Abandon de la couleur P1P1–4 (Pivot) | **10.3%** | 8.8% | `+1.5%` |
| Decks avec Splash (3+ couleurs) | **45.9%** | 45.1% | `+0.8%` |
| Fixers joués en maindeck | **3.82** | 3.67 | `+0.15` |
| Sorts CMC 1–2 joués en maindeck | **9.03** | 8.99 | `+0.04` |
| Removals joués en maindeck | **5.12** | 4.93 | `+0.20` |
| Taux de prise d'un signal tardif P1P5–8 | **43.6%** | 37.3% | `+6.3%` |

---

### Artefacts générés (prêts pour le futur overlay TypeScript/Electron)
- `backend/draft-assistant/artifacts/draft_model_weights.json` — poids 4 phases + méta-paramètres Soft-Lock
- `backend/draft-assistant/artifacts/parity_fixtures.json` — 20 picks réels avec vecteurs de features et probabilités exactes pour tester la parité Python ↔ TypeScript
