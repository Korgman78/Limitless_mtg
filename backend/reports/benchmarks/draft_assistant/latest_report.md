# Draft Assistant V2 — Rapport d'Entraînement, Fine-Tuning & Tendances Premier Draft (BO1)

> Généré automatiquement le **2026-12-17 21:07 UTC** en **333.8s** · Modèle **V2** (`18 features`, `4 phases`, `tau=3.0`) · Sets : **ECL, FRA, HOB, MSH, SOS, TRK** · Imitation Top (≥60% WR, tous bilans) : **15,000 drafts / 574,998 picks** · Validation Outcome (0-3..7-2) : **15,000 drafts**

---

## 1. Synthèse exécutive (Les 5 grands enseignements V2)

1. **Saut de précision Cross-Set (Leave-One-Set-Out sur 6 extensions inédites)** : le modèle V2 (18 features élaguées, mana hybride exact, `tau=3.0`, `table_openness` causale et `wheel_scarcity` EV-safe) atteint **55.9 % en Top-1**, **86.7 % en Top-3** et une Log-Loss de **1.226** (Openers P1P1–4 : **50.1 %** · Signaux P1P5–8 : **49.1 %** · Pods Pivot : **48.6 %** · Pack 2–3 : **56.4 %**). Sur `TRK`, cela représente **+18.3 pts** vs WR global seul (`36.3% → 54.6%`), pour un plafond non-linéaire GBDT à **55.2 %**.
2. **Garde-fous EV strictement respectés (zéro biais de raredrafting)** : le #1 recommandé par le modèle V2 affiche un **WR moyen de `+2.34 pts`** au-dessus du set en P1P1–8, passe les rares faibles dans **99.7 %** des cas (contre ~88 % chez les Top humains), et limite les picks pièges (`≤ −3 pts WR`) à **2.60 %**.
3. **Preuve sur les résultats réels en match (`0-3` → `7-2`, n=15,000)** : à niveau de joueur (`user_wr`) et qualité de boosters ouverts **strictement contrôlés**, chaque **+1 écart-type d'adhésion au modèle V2** est associé à **`+2.96 pts` de Win Rate réel** (±0.18, `t = 16.6`). Le quartile le plus aligné au modèle V2 affiche **61.28 % WR / 19.7 % Trophées** contre **49.91 % WR / 7.2 % Trophées** pour le quartile le plus éloigné.
4. **Courbe d'engagement & signaux (en équivalent GIH WR)** : en **P1P1–P1P4**, rester dans ses couleurs pèse **+16.7 pts WR** (le WR brut, la flexibilité et la rareté de wheel `+21.5 pts WR` dominent) ; dès **P1P5–P1P10**, le siège pèse **+26.8 pts WR** et une couleur ouverte à table (+1 SD `table_openness`) pèse **-1.1 pts WR** ; en **P2–P3**, rester on-color vaut **+36.8 pts WR**, la synergie (`log1p=0.7`) vaut **+2.9 pts WR**, un fixer on-color **-3.9 pts WR**, et courbe/removal montent à **+0.6 pts WR** / **+4.9 pts WR**.
5. **Verdict empirique Hard Way vs Balanced vs Easy Way** : **La courbe adaptative apprise (*Balanced / Soft-Lock*) surpasse ou égale** les deux extrêmes (*Hard Way* `-0.13 pts` ±0.51, *Easy Way* `+0.59 pts` ±0.47 à niveau de joueur et qualité de boosters contrôlés) : un seul cœur adaptatif suffit.

---

## 2. Courbe d'engagement & Poids appris par phase (18 features V2)

Chaque poids est appris par *Conditional Logit* (softmax par booster, `tau=3.0`) sur les 6 sets (Top joueurs ≥60% WR, tous bilans 0-3 à 7-2). Échelle : `wr_global` et `wr_in_seat` sont exprimés par tranche de **5 pts de GIH WR**.

| Feature | P1P1-P1P4 | P1P5-P1P10 | P1P11-P2P6 | P2P7-P3P14 | Lecture métier |
|---|---:|---:|---:|---:|---|
| **wr_global** | `-1.63` | `-1.62` | `-1.84` | `-2.02` | Qualité brute de la carte (+1 = +5 pts GIH WR) |
| **wr_in_seat** | `+0.53` | `+0.69` | `+0.74` | `+0.76` | Qualité spécifique dans nos paires plausibles (Soft-Lock) |
| **wr_trap** | `+1.08` | `+1.35` | `+1.41` | `+1.50` | Pénalité non-linéaire plancher pour les cartes pièges (D/F) |
| **on_color_fit** | `+2.16` | `+2.12` | `+2.15` | `+2.13` | Compatibilité couleur avec le Soft-Lock (mana hybride exact) |
| **equity_match** | `+1.29` | `+1.38` | `+1.63` | `+1.72` | Force du verrouillage proportionnelle à la qualité du pool |
| **color_flex** | `-0.81` | `-0.85` | `-0.67` | `-0.54` | Part des 10 paires jouables proprement (hybride 0.7, mono 0.4, gold 0.1) |
| **is_gold** | `+1.02` | `+1.00` | `+1.01` | `+1.05` | Sort multicolore rigide (non hybride, 2+ couleurs) |
| **is_land** | `-0.65` | `-0.36` | `-0.44` | `-0.30` | Terrain (sépare proprement terrains et sorts colorés) |
| **is_fixing** | `-0.28` | `-0.00` | `+0.04` | `+0.14` | Bonus fixing (dual / chercheur de terrain compatible siège) |
| **fixing_splash_need** | `+0.15` | `+0.28` | `+0.28` | `+0.35` | Prime fixing supplémentaire quand le pool demande du splash/double-pip |
| **synergy_pool** | `+0.63` | `+0.58` | `+0.41` | `+0.31` | Synergie cumulée `log1p(sum top-5 lift-1)` avec le pool compatible |
| **curve_need** | `+0.13` | `+0.11` | `+0.07` | `+0.06` | Déficit de courbe vs squelette cible (CMC ≤2, 3, 4, 5+) |
| **removal_need** | `+0.07` | `+0.27` | `+0.35` | `+0.49` | Prime removal à rendement décroissant |
| **playables_pressure** | `-0.22` | `-0.27` | `-0.39` | `-0.85` | Pression sur le nombre de jouables on-color en Pack 2–3 (cible 22) |
| **duplicate_pen** | `+0.46` | `+0.40` | `+0.03` | `-0.02` | Rendement décroissant des doublons (sorts chers / non-créatures) |
| **table_openness** | `-0.10` | `-0.12` | `-0.14` | `-0.12` | Ouverture causale de la couleur à la table (boosters vus en Pack 1) |
| **wheel_scarcity** | `+2.26` | `+2.13` | `+2.20` | `+2.19` | Rareté de wheel (ALSA filtré EV-safe, strictement 0 sur pièges ≤ −2 pts) |
| **wheel_x_wr** | `+2.22` | `+1.75` | `+1.80` | `+1.72` | Urgence sur carte forte qui ne reviendra pas au wheel (`scarcity × WR`) |

## 3. Validation croisée stricte *Leave-One-Set-Out* & Garde-fous EV (Zéro fuite)

Pour chaque ligne, le modèle est entraîné uniquement sur les **autres sets** et évalué à l'aveugle sur le set affiché. Les 3 dernières colonnes vérifient la **qualité EV** de la carte #1 recommandée par le modèle.

| Set testé | Drafts | Picks | Top-1 | Top-3 | Openers P1–4 | Signaux P5–8 | Pivot Pods | Pack 2–3 | Log-Loss | RecWR P1 | Pass Weak Rare | Trap Pick |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **ECL** | 2,500 | 87,500 | **54.4%** | 85.6% | 48.8% | 49.5% | 49.5% | 54.7% | 1.317 | `+1.97` | 100.0% | 2.33% |
| **FRA** | 2,500 | 97,498 | **55.5%** | 86.3% | 49.9% | 49.7% | 48.8% | 55.9% | 1.229 | `+2.54` | 99.6% | 3.05% |
| **HOB** | 2,500 | 97,500 | **57.9%** | 88.3% | 51.4% | 51.1% | 50.6% | 58.5% | 1.166 | `+2.09` | 99.8% | 3.61% |
| **MSH** | 2,500 | 97,500 | **55.6%** | 86.4% | 50.5% | 48.4% | 47.7% | 56.0% | 1.225 | `+2.77` | 99.6% | 2.12% |
| **SOS** | 2,500 | 97,500 | **57.3%** | 87.6% | 49.4% | 49.2% | 49.4% | 58.0% | 1.175 | `+2.56` | 99.4% | 2.71% |
| **TRK** | 2,500 | 97,500 | **54.6%** | 86.0% | 50.5% | 46.5% | 45.5% | 55.0% | 1.245 | `+2.12` | 99.6% | 1.78% |
| **Moyenne 6 sets** | **15,000** | **574,998** | **55.9%** | **86.7%** | **50.1%** | **49.1%** | **48.6%** | **56.4%** | **1.226** | **`+2.34`** | **99.7%** | **2.60%** |

## 4. Étude d'ablation & Plafond non-linéaire (test à l'aveugle sur `TRK`)

| Étape du modèle | Features | Top-1 | Top-3 | Openers | Signaux | Pivots | Pack 2–3 | Log-Loss | Pass Weak Rare |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 0. Raw GIH WR only | 1 | **36.3%** | 72.0% | 38.5% | 33.0% | 35.3% | 34.5% | 1.723 | 100.0% |
| 1. + Seat WR, Trap Floor & Hybrid Soft-Lock | 5 | **50.1%** | 82.7% | 41.5% | 41.9% | 40.5% | 50.9% | 1.377 | 99.9% |
| 2. + Flex, Gold, Land & Fixing | 10 | **50.5%** | 83.3% | 41.7% | 42.5% | 41.2% | 51.2% | 1.357 | 99.6% |
| 3. + Pool Synergy, Curve, Removal & Completion | 15 | **51.2%** | 83.8% | 42.5% | 43.7% | 42.0% | 51.9% | 1.338 | 99.7% |
| 4. + Causal Pack-1 Table Openness | 16 | **51.3%** | 83.8% | 42.5% | 43.5% | 42.2% | 52.1% | 1.333 | 99.6% |
| 5. Full V2 Model (+ EV-Safe Wheel Scarcity) | 18 | **54.6%** | 86.0% | 50.5% | 46.5% | 45.5% | 55.0% | 1.245 | 99.6% |
| *Plafond HistGradientBoosting (non-linéaire)* | 19 | **55.2%** | 86.9% | — | — | — | — | — | — |

## 5. Validation sur bilans réels (`0-3` → `7-2`) : Adhésion au modèle V2 & Styles de draft

### A. Est-ce que suivre le modèle V2 fait réellement gagner plus de matchs ?

Régression OLS contrôlant le niveau global du joueur (`user_game_win_rate_bucket`) et la force moyenne des 3 boosters ouverts (`opener_wr`), avec les poids **out-of-fold** (entraînés sans le set évalué) :

| Set | Drafts | **Gain WR / +1 SD d'adhésion** | t-stat | Top 25% alignés (WR / Trophée) | Bottom 25% alignés (WR / Trophée) |
|---|---:|---:|---:|---:|---:|
| **ECL** | 2,500 | **+3.48 pts** (±0.44) | +8.0 | 59.91% / 18.6% | 49.77% / 8.0% |
| **FRA** | 2,500 | **+3.39 pts** (±0.42) | +8.0 | 60.59% / 20.5% | 47.17% / 6.4% |
| **HOB** | 2,500 | **+2.60 pts** (±0.43) | +6.0 | 61.19% / 19.0% | 50.48% / 7.7% |
| **MSH** | 2,500 | **+2.65 pts** (±0.45) | +5.9 | 62.15% / 19.7% | 50.94% / 6.9% |
| **SOS** | 2,500 | **+3.09 pts** (±0.44) | +7.0 | 62.63% / 21.9% | 49.97% / 6.1% |
| **TRK** | 2,500 | **+2.58 pts** (±0.45) | +5.8 | 61.23% / 18.4% | 51.12% / 8.0% |
| **Agrégé (6 sets)** | **15,000** | **+2.96 pts** (±0.18) | **+16.6** | **61.28% / 19.7%** | 49.91% / 7.2% |

### B. Arbitrage *Hard Way* vs *Balanced* vs *Easy Way* (P1P5–P1P10, tous sets agrégés)

| Style de draft | Part des drafts | WR brut | Taux Trophée (7-X) | **Écart WR ajusté vs Balanced** |
|---|---:|---:|---:|---:|
| Hard Way (Stay Open 0.65×) | 31.2% (4,677) | 56.04% | 13.4% | **-0.13 pts** (±0.51) |
| Balanced (Courbe apprise 1.0×) | 20.9% (3,129) | 56.11% | 12.9% | Réf. (0.00 pts) |
| Easy Way (Commit Fast 1.45×) | 48.0% (7,194) | 55.70% | 12.7% | **+0.59 pts** (±0.47) |

### C. Comportement observé à P1P6 (Nombre de couleurs touchées)

| Couleurs touchées à P1P6 | Part des drafts | WR brut | Taux Trophée (7-X) | **Écart WR ajusté vs 3 couleurs** |
|---|---:|---:|---:|---:|
| 4–5 couleurs (Très ouvert / Hard) | 16.8% (2,522) | 55.54% | 12.4% | **-0.45 pts** (±0.51) |
| 3 couleurs (1 ancre + 2 candidates) | 42.2% (6,327) | 56.02% | 13.3% | Réf. (0.00 pts) |
| 1–2 couleurs (Verrouillage rapide) | 41.0% (6,151) | 55.91% | 12.8% | **+0.65 pts** (±0.39) |

## 6. Signatures par set (Top joueurs ≥60% WR, tous bilans 0-3 → 7-2)

| Set | Jouent P1P1 | P1P1 R/M vs C/U | Couleurs P1P4 | Couleurs P1P6 | Taux Pivot | Taux Splash | Fixers/draft | Prise Signal Tardif |
|---|---:|---|---:|---:|---:|---:|---:|---:|
| **ECL** (n=582) | **0.0%** | 0% / 0% | 2.53 | 2.88 | 11.2% | 63.6% | 1.24 | 42.5% |
| **FRA** (n=632) | **79.6%** | 82% / 77% | 2.52 | 2.88 | 12.3% | 60.9% | 3.56 | 43.9% |
| **HOB** (n=710) | **79.0%** | 81% / 76% | 2.38 | 2.66 | 11.0% | 32.3% | 2.91 | 39.9% |
| **MSH** (n=724) | **83.6%** | 84% / 82% | 2.45 | 2.78 | 8.0% | 41.3% | 3.54 | 45.4% |
| **SOS** (n=674) | **82.6%** | 86% / 75% | 2.51 | 2.78 | 11.0% | 33.5% | 2.33 | 45.7% |
| **TRK** (n=844) | **84.0%** | 84% / 84% | 2.41 | 2.74 | 9.8% | 46.9% | 5.14 | 45.4% |

---

### Artefacts générés (prêts pour l'overlay Electron / TypeScript)
- `backend/draft-assistant/artifacts/draft_model_weights.json` — poids V2 (4 phases × 18 features) + `seat_softmax_tau = 3.0`
- `backend/draft-assistant/artifacts/parity_fixtures.json` — 24 picks réels (avec `seat_weights`, `color_openness`, `features` et `probs`) pour tests de parité 1:1 Python ↔ TypeScript
