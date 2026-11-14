import requests
import os
import time
import random
import argparse
from datetime import datetime, timedelta, timezone
from dotenv import load_dotenv
from pathlib import Path

# ==============================================================================
# 1. CONFIGURATION
# ==============================================================================

# Sets et formats à traiter (modifiable)
# Ce script ne consulte PAS le flag `active` : les sets listés ici sont scrapés
# tels quels. C'est voulu — le scrap ne voit que les dernières 24 h, donc TRK doit
# être ciblé AVANT la sortie Arena (2026-11-10) sous peine de perdre les premiers
# jours de trophy decks, qui ne sont pas rattrapables sans replay manuel `--date`.
TARGET_SET_CODES = ["FRA", "TRK"]  # Ex: ["FDN", "DSK"] ou [] pour tous les sets actifs
TARGET_FORMATS = ["PremierDraft", "TradDraft", "ArenaDirect_Sealed"]  # Formats à scraper

# Date cible (None = dernières 24h, ou "YYYY-MM-DD" pour une date spécifique)
TARGET_DATE = None  # Ex: "2025-01-20" pour scraper les decks du 20 janvier 2025

# Rattrapage : tous les trophees depuis cette date ("YYYY-MM-DD"), jusqu'a
# maintenant. L'API ne renvoie que les ~100 derniers trophees par couleur, donc
# un trou de plusieurs jours n'est rattrapable qu'en partie.
SINCE_DATE = None

# Toutes les combinaisons de couleurs (31 au total)
ALL_COLOR_COMBINATIONS = [
    # 5 mono-couleurs
    "W", "U", "B", "R", "G",
    # 10 bi-couleurs
    "WU", "WB", "WR", "WG", "UB", "UR", "UG", "BR", "BG", "RG",
    # 10 tri-couleurs
    "WUB", "WUR", "WUG", "WBR", "WBG", "WRG", "UBR", "UBG", "URG", "BRG",
    # 5 quadri-couleurs
    "WUBR", "WUBG", "WURG", "WBRG", "UBRG",
    # 1 penta-couleur
    "WUBRG"
]

# --- ENVIRONNEMENT ---
current_dir = Path(__file__).parent
root_dir = current_dir.parent
env_path = root_dir / '.env'
load_dotenv(dotenv_path=env_path)

SUPABASE_URL = os.getenv("SUPABASE_URL") or os.getenv("VITE_SUPABASE_URL")
SUPABASE_KEY = os.getenv("SUPABASE_KEY") or os.getenv("VITE_SUPABASE_KEY")

# Cookie de session 17lands. Depuis 2026 l'endpoint /api/trophies/ exige
# une session authentifiee : sans cookie l'API renvoie un wrapper vide au
# lieu d'un 401, ce qui masquait l'echec de l'ETL silencieusement.
LANDS17_COOKIE = os.getenv("LANDS17_COOKIE")

# Headers pour 17lands (bonnes pratiques scraping)
HEADERS_17LANDS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    "Accept": "application/json",
    "Accept-Language": "en-US,en;q=0.9",
    # Pas de "br" : depuis octobre 2026, 17Lands repond en Brotli quand on
    # l'annonce, et requests ne sait pas le decoder sans le paquet `brotli`.
    # Chaque reponse devenait du JSON illisible, sans aucune erreur visible.
    "Accept-Encoding": "gzip, deflate",
    "Connection": "keep-alive",
    "Cache-Control": "no-cache",
    "Origin": "https://www.17lands.com",
    "Referer": "https://www.17lands.com/trophy_decks",
}
if LANDS17_COOKIE:
    HEADERS_17LANDS["Cookie"] = LANDS17_COOKIE

HEADERS_SUPABASE = {
    "apikey": SUPABASE_KEY,
    "Authorization": f"Bearer {SUPABASE_KEY}",
    "Content-Type": "application/json",
    "Prefer": "resolution=merge-duplicates"
}

# ==============================================================================
# 2. FONCTIONS UTILITAIRES
# ==============================================================================

def random_sleep(min_seconds=2.5, max_seconds=4.0):
    """Sleep aléatoire pour éviter le rate limiting"""
    sleep_time = random.uniform(min_seconds, max_seconds)
    print(f"   💤 Pause {sleep_time:.1f}s...")
    time.sleep(sleep_time)

def get_date_range():
    """
    Retourne (start_time, end_time) pour filtrer les trophies.
    - Si TARGET_DATE est défini: retourne la journée complète de cette date
    - Sinon: retourne les dernières 24h
    """
    if SINCE_DATE:
        start_time = datetime.strptime(SINCE_DATE, "%Y-%m-%d").replace(tzinfo=timezone.utc)
        return start_time, datetime.now(timezone.utc)
    if TARGET_DATE:
        # Parse la date cible
        target = datetime.strptime(TARGET_DATE, "%Y-%m-%d").replace(tzinfo=timezone.utc)
        start_time = target  # 00:00:00 UTC
        end_time = target + timedelta(days=1)  # 23:59:59 UTC (jour suivant)
        return start_time, end_time
    else:
        # Dernières 24h
        now = datetime.now(timezone.utc)
        start_time = now - timedelta(hours=24)
        end_time = now
        return start_time, end_time

def parse_trophy_time(time_str):
    """Parse le timestamp d'un trophy deck (format ISO) et retourne un datetime UTC"""
    if not time_str:
        return None
    try:
        # Format: "2024-01-15T10:30:00Z" ou "2024-01-15T10:30:00" ou avec offset
        if time_str.endswith('Z'):
            time_str = time_str[:-1] + '+00:00'
        dt = datetime.fromisoformat(time_str)
        # S'assurer que le datetime est timezone-aware (UTC)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt
    except Exception:
        return None

def normalize_colors(colors_str):
    """Normalise les couleurs en ordre WUBRG standard"""
    if not colors_str:
        return ""
    order = "WUBRG"
    chars = sorted(set(colors_str.upper()), key=lambda c: order.index(c) if c in order else 99)
    return "".join(c for c in chars if c in order)

def fetch_with_retry(url, context_name="Data", max_retries=3, method="GET", payload=None):
    """Fetch avec retry et gestion des erreurs (incluant 403). Supporte GET et POST."""
    for attempt in range(max_retries):
        try:
            if method == "POST" and payload:
                print(f"   📡 POST: {url} | {context_name}")
                response = requests.post(url, json=payload, headers=HEADERS_17LANDS, timeout=30)
            else:
                print(f"   📡 GET: {url[:100]}...")
                response = requests.get(url, headers=HEADERS_17LANDS, timeout=30)

            if response.status_code == 200:
                return response.json()
            elif response.status_code == 429:
                wait_time = 60 * (attempt + 1)
                print(f"   ⏳ Rate limit (429). Attente {wait_time}s...")
                time.sleep(wait_time)
            elif response.status_code == 403:
                # 403 = bloqué temporairement, attendre plus longtemps
                wait_time = 90 * (attempt + 1)
                print(f"   🚫 Bloqué (403). Attente {wait_time}s...")
                time.sleep(wait_time)
            elif response.status_code == 404:
                print(f"   ⚠️ Pas de données (404) pour {context_name}")
                return None
            else:
                print(f"   ❌ Erreur {response.status_code}: {response.text[:200]}")
                if attempt < max_retries - 1:
                    time.sleep(10)
        except requests.exceptions.Timeout:
            print(f"   ⏱️ Timeout, tentative {attempt + 1}/{max_retries}")
            time.sleep(10)
        except Exception as e:
            print(f"   ❌ Exception: {e}")
            if attempt < max_retries - 1:
                time.sleep(10)

    return None

# ==============================================================================
# 3. RECUPERATION DES DONNEES SUPABASE
# ==============================================================================

def get_active_sets():
    """Récupère les sets actifs depuis Supabase"""
    url = f"{SUPABASE_URL}/rest/v1/sets?active=eq.true&select=code,start_date"
    try:
        response = requests.get(url, headers=HEADERS_SUPABASE)
        if response.status_code == 200:
            return response.json()
        else:
            print(f"❌ Erreur fetch sets: {response.text}")
            return []
    except Exception as e:
        print(f"❌ Exception fetch sets: {e}")
        return []

def get_existing_deck_ids(set_code, fmt):
    """Récupère tous les aggregate_id déjà en BDD pour éviter les doublons (avec pagination)"""
    all_ids = set()
    offset = 0
    page_size = 1000
    max_retries = 3

    # D'abord, obtenir le count total pour vérification
    count_url = f"{SUPABASE_URL}/rest/v1/trophy_decks?set_code=eq.{set_code}&format=eq.{fmt}&select=count"
    count_headers = {**HEADERS_SUPABASE, "Prefer": "count=exact", "Range-Unit": "items", "Range": "0-0"}
    try:
        count_resp = requests.get(count_url, headers=count_headers)
        content_range = count_resp.headers.get("content-range", "")
        if "/" in content_range:
            expected_count = int(content_range.split("/")[-1])
            print(f"   📊 Count total attendu: {expected_count} decks")
        else:
            expected_count = 0
            print(f"   ⚠️ Impossible d'obtenir le count total (header: {content_range})")
    except Exception as e:
        expected_count = 0
        print(f"   ⚠️ Exception count: {e}")

    # Pagination par curseur (id > dernier id vu) : avec un offset, Postgres
    # relit toutes les lignes precedentes a chaque page, et la 1re page de
    # FRA/PremierDraft (8 600+ decks) finissait deja en statement timeout. Le
    # format etait alors abandonne sans bruit, chaque jour.
    last_id = None
    while True:
        cursor = f"&id=gt.{last_id}" if last_id is not None else ""
        url = f"{SUPABASE_URL}/rest/v1/trophy_decks?set_code=eq.{set_code}&format=eq.{fmt}{cursor}&select=id,aggregate_id&order=id&limit={page_size}"

        success = False
        is_last_page = False
        for attempt in range(max_retries):
            try:
                response = requests.get(url, headers=HEADERS_SUPABASE, timeout=30)
                if response.status_code == 200:
                    data = response.json()
                    if not data:
                        is_last_page = True
                        success = True
                        break  # Plus de données
                    for row in data:
                        all_ids.add(row['aggregate_id'])
                    print(f"   📄 Page {offset // page_size + 1}: {len(data)} IDs (total: {len(all_ids)})")
                    if len(data) < page_size:
                        is_last_page = True
                        success = True
                        break  # Dernière page
                    last_id = data[-1]['id']
                    offset += page_size
                    success = True
                    break
                else:
                    print(f"   ⚠️ Erreur page {offset // page_size + 1} (tentative {attempt + 1}): {response.status_code}")
                    time.sleep(3 * (attempt + 1))
            except Exception as e:
                print(f"   ⚠️ Exception page {offset // page_size + 1} (tentative {attempt + 1}): {e}")
                time.sleep(2)

        if not success:
            print(f"   ❌ ÉCHEC: Impossible de charger tous les IDs existants après {max_retries} tentatives")
            print(f"   ❌ Chargé: {len(all_ids)} / Attendu: {expected_count}")
            return None

        if is_last_page:
            break

    # Vérification finale
    if expected_count > 0 and len(all_ids) < expected_count * 0.95:  # Tolérance de 5%
        print(f"   ❌ ALERTE: IDs chargés ({len(all_ids)}) << attendus ({expected_count})")
        return None

    print(f"   ✅ {len(all_ids)} IDs existants chargés avec succès")
    return all_ids

# ==============================================================================
# 4. FONCTIONS DE SCRAPING 17LANDS
# ==============================================================================

def fetch_trophies(expansion, format_type, colors=None):
    """
    Récupère la liste des trophies pour un set/format/couleur via POST.
    Utilise le même endpoint que l'interface web de 17lands.

    L'endpoint a migre de /data/trophies/ vers /api/trophies/ courant 2026 et
    renvoie maintenant un wrapper {copyright, notes, data: [...]} au lieu
    d'une liste brute.
    """
    url = "https://www.17lands.com/api/trophies/"

    payload = {
        "expansion": expansion,
        "event_type": format_type,
        "card_names": [],
        "ranks": [],
        "deck_colors": [colors] if colors else []
    }

    response = fetch_with_retry(
        url,
        context_name=f"Trophies {expansion}/{format_type}/{colors or 'ALL'}",
        method="POST",
        payload=payload
    )

    if response is None:
        return None
    if isinstance(response, dict):
        return response.get("data", [])
    return response

def fetch_deck_details(aggregate_id, deck_index=0):
    """Récupère les détails d'un deck par son ID.

    L'endpoint a migre de /data/deck vers /api/deck/draft/ courant 2026 et
    enveloppe maintenant la reponse dans {copyright, notes, data: {...}}.
    L'ancien /data/deck repond encore mais renvoie un placeholder (40 Plains)
    pour les comptes non-proprietaires.
    """
    url = f"https://www.17lands.com/api/deck/draft/?draft_id={aggregate_id}&deck_index={deck_index}"
    response = fetch_with_retry(url, f"Deck {aggregate_id}")

    if response is None:
        return None
    if isinstance(response, dict) and "data" in response:
        return response["data"]
    return response

def process_deck_to_cardlist(deck_data):
    """
    Transforme les données d'un deck en liste de cartes avec quantités.
    Retourne un dict {card_name: quantity} pour le maindeck uniquement.
    """
    if not deck_data:
        return None

    cards_info = deck_data.get('cards', {})

    # Chercher le groupe "Deck" (maindeck)
    for group in deck_data.get('groups', []):
        group_name = group.get('name', '').lower()
        if group_name in ['deck', 'maindeck', 'main']:
            card_ids = group.get('cards', [])

            # Compter les occurrences de chaque carte
            card_counts = {}
            for cid in card_ids:
                card_obj = cards_info.get(str(cid), {})
                name = card_obj.get('name')
                if name:
                    card_counts[name] = card_counts.get(name, 0) + 1

            return card_counts

    # Fallback: prendre le premier groupe non-sideboard
    for group in deck_data.get('groups', []):
        group_name = group.get('name', '').lower()
        if 'sideboard' not in group_name and 'side' not in group_name:
            card_ids = group.get('cards', [])
            card_counts = {}
            for cid in card_ids:
                card_obj = cards_info.get(str(cid), {})
                name = card_obj.get('name')
                if name:
                    card_counts[name] = card_counts.get(name, 0) + 1
            if card_counts:
                return card_counts

    return None

# ==============================================================================
# 5. INGESTION DES TROPHY DECKS
# ==============================================================================

def ingest_trophy_decks(set_code, formats):
    """
    Ingère les trophy decks pour un set donné, tous formats et toutes couleurs.
    Filtre par date selon TARGET_DATE (date spécifique) ou dernières 24h.
    """
    print(f"\n{'='*60}")
    print(f"🏆 TROPHY DECKS - Set: {set_code}")
    print(f"{'='*60}")

    start_time, end_time = get_date_range()
    if TARGET_DATE:
        print(f"📅 Date cible: {TARGET_DATE} (de {start_time.isoformat()} à {end_time.isoformat()})")
    else:
        print(f"📅 Période: dernières 24h (depuis {start_time.isoformat()})")

    stats = {"total_fetched": 0, "total_saved": 0, "skipped_old": 0, "skipped_error": 0, "skipped_existing": 0,
             "trophy_calls": 0, "trophy_failures": 0, "formats_abandoned": 0}
    request_count = 0  # Compteur pour pause périodique

    for fmt in formats:
        print(f"\n📂 Format: {fmt}")

        # Récupérer les IDs déjà en BDD pour éviter les doublons
        existing_ids = get_existing_deck_ids(set_code, fmt)
        if existing_ids is None:
            print(f"   ❌ ABANDON du format {fmt}: impossible de charger les IDs existants")
            print(f"   ❌ Ceci évite d'écraser les archetypes existants par erreur")
            stats["formats_abandoned"] += 1
            continue
        print(f"   📦 {len(existing_ids)} decks déjà en BDD")

        # Parcourir chaque combinaison de couleurs (un appel API par couleur)
        for color_combo in ALL_COLOR_COMBINATIONS:
            # Récupérer les trophies pour cette couleur spécifique
            trophies = fetch_trophies(set_code, fmt, colors=color_combo)
            random_sleep(3.0, 5.0)
            request_count += 1
            stats["trophy_calls"] += 1
            if trophies is None:  # echec reseau / reponse illisible (≠ liste vide)
                stats["trophy_failures"] += 1

            if not trophies:
                continue

            # Filtrer par date (plage définie par TARGET_DATE ou dernières 24h)
            recent_trophies = []
            for trophy in trophies:
                trophy_time = parse_trophy_time(trophy.get('time'))
                if trophy_time and start_time <= trophy_time < end_time:
                    recent_trophies.append(trophy)
                else:
                    stats["skipped_old"] += 1

            if not recent_trophies:
                continue

            print(f"   🎨 {color_combo}: {len(recent_trophies)} decks récents (sur {len(trophies)} total)")

            # Récupérer les détails de chaque deck
            color_records = []
            for trophy in recent_trophies:
                agg_id = trophy.get('aggregate_id')
                if not agg_id:
                    continue

                # Skip si déjà en BDD
                if agg_id in existing_ids:
                    stats["skipped_existing"] += 1
                    print(f"   ⏭️ Skip doublon: {agg_id[:16]}...")
                    continue

                stats["total_fetched"] += 1
                request_count += 1

                # Pause longue toutes les 15 requêtes
                if request_count % 15 == 0:
                    print(f"   ⏸️ Pause préventive (après {request_count} requêtes)...")
                    time.sleep(45)

                # Fetch deck details (avec le bon deck_index du trophy)
                trophy_deck_index = trophy.get('deck_index', 0)
                deck_data = fetch_deck_details(agg_id, deck_index=trophy_deck_index)
                random_sleep(4.0, 6.0)  # Sleep plus long entre chaque requête

                if not deck_data or deck_data.get('status') == 'error':
                    stats["skipped_error"] += 1
                    if deck_data and deck_data.get('message'):
                        print(f"      ⚠️ {agg_id[:16]}... : {deck_data['message']}")
                    continue

                # Extraire la liste de cartes
                cardlist = process_deck_to_cardlist(deck_data)
                if not cardlist:
                    stats["skipped_error"] += 1
                    continue

                # Créer le record pour Supabase
                record = {
                    "set_code": set_code,
                    "format": fmt,
                    "archetype": color_combo,
                    "aggregate_id": agg_id,
                    "wins": trophy.get('wins', 0),
                    "losses": trophy.get('losses', 0),
                    "trophy_time": trophy.get('time'),
                    "cardlist": cardlist,  # JSON: {card_name: quantity}
                    "scraped_at": datetime.now(timezone.utc).isoformat()
                }

                color_records.append(record)

            # Sauvegarder au fil de l'eau après chaque combinaison de couleurs
            if color_records:
                api_url = f"{SUPABASE_URL}/rest/v1/trophy_decks?on_conflict=aggregate_id"
                try:
                    resp = requests.post(api_url, json=color_records, headers=HEADERS_SUPABASE)
                    if resp.status_code >= 400:
                        print(f"      ❌ Erreur sauvegarde {color_combo}: {resp.text[:200]}")
                    else:
                        stats["total_saved"] += len(color_records)
                        print(f"      ✅ {len(color_records)} decks {color_combo} sauvegardés")
                        # Ajouter les IDs sauvegardés pour éviter les doublons dans la même session
                        for rec in color_records:
                            existing_ids.add(rec['aggregate_id'])
                except Exception as e:
                    print(f"      ❌ Exception POST {color_combo}: {e}")

    # Résumé
    print(f"\n📈 Résumé {set_code}:")
    print(f"   - Decks récupérés: {stats['total_fetched']}")
    print(f"   - Decks sauvegardés: {stats['total_saved']}")
    print(f"   - Déjà en BDD (skip): {stats['skipped_existing']}")
    print(f"   - Hors période: {stats['skipped_old']}")
    print(f"   - Erreurs: {stats['skipped_error']}")
    print(f"   - Appels /api/trophies/ en echec: {stats['trophy_failures']} / {stats['trophy_calls']}")
    print(f"   - Formats abandonnes: {stats['formats_abandoned']}")

    return stats

# ==============================================================================
# MAIN
# ==============================================================================

def parse_arguments():
    """Parse les arguments de la ligne de commande"""
    parser = argparse.ArgumentParser(description='Scrape 17lands trophy decks')
    parser.add_argument(
        '--date', '-d',
        type=str,
        default=None,
        help='Date cible au format YYYY-MM-DD (défaut: dernières 24h)'
    )
    parser.add_argument(
        '--since',
        type=str,
        default=None,
        help='Rattrapage : tous les trophees depuis YYYY-MM-DD jusqu\'a maintenant'
    )
    parser.add_argument(
        '--sets', '-s',
        type=str,
        nargs='+',
        default=None,
        help='Codes des sets à scraper (ex: --sets FDN DSK)'
    )
    parser.add_argument(
        '--formats', '-f',
        type=str,
        nargs='+',
        default=None,
        help='Formats à scraper (ex: --formats PremierDraft TradDraft)'
    )
    parser.add_argument(
        '--colors', '-c',
        type=str,
        nargs='+',
        default=None,
        help='Combinaisons de couleurs à scraper (ex: --colors WU WB WUB)'
    )
    return parser.parse_args()

if __name__ == "__main__":
    args = parse_arguments()

    # Override des configs par les arguments CLI
    if args.date:
        TARGET_DATE = args.date
    if args.since:
        SINCE_DATE = args.since
    if args.sets:
        TARGET_SET_CODES = list(args.sets)
    if args.formats:
        TARGET_FORMATS = list(args.formats)
    if args.colors:
        ALL_COLOR_COMBINATIONS = list(args.colors)

    print("🏆 ETL Trophy Decks - Démarrage")
    print(f"⏰ {datetime.now(timezone.utc).isoformat()}")

    if not SUPABASE_URL or not SUPABASE_KEY:
        print("❌ ERREUR: Variables d'environnement SUPABASE manquantes.")
        exit(1)

    if not LANDS17_COOKIE:
        print("❌ ERREUR: LANDS17_COOKIE manquant — depuis 2026 /api/trophies/ exige")
        print("   un cookie de session authentifie (au minimum remember_token=...).")
        print("   Sans cookie l'API renvoie une liste vide sans erreur, ce qui fige")
        print("   silencieusement le pipeline. Configurer le secret puis relancer.")
        exit(1)

    # Déterminer les sets à traiter
    if TARGET_SET_CODES:
        sets_to_process = [{"code": code} for code in TARGET_SET_CODES]
        print(f"📋 Sets ciblés: {TARGET_SET_CODES}")
    else:
        all_active = get_active_sets()
        sets_to_process = all_active
        print(f"📋 Sets actifs: {[s['code'] for s in sets_to_process]}")

    if not sets_to_process:
        print("⚠️ Aucun set à traiter.")
        exit(0)

    print(f"📋 Formats: {TARGET_FORMATS}")
    print(f"🎨 Combinaisons de couleurs: {len(ALL_COLOR_COMBINATIONS)} {ALL_COLOR_COMBINATIONS if len(ALL_COLOR_COMBINATIONS) <= 5 else ''}")
    if TARGET_DATE:
        print(f"📅 Date cible: {TARGET_DATE}")

    # Traiter chaque set
    total_stats = {"total_fetched": 0, "total_saved": 0, "skipped_old": 0, "skipped_error": 0, "skipped_existing": 0,
                   "trophy_calls": 0, "trophy_failures": 0, "formats_abandoned": 0}

    for s in sets_to_process:
        set_code = s['code']
        stats = ingest_trophy_decks(set_code, TARGET_FORMATS)

        for key in total_stats:
            total_stats[key] += stats.get(key, 0)

    # Résumé final
    print(f"\n{'='*60}")
    print("✨ ETL Trophy Decks - Terminé")
    print(f"{'='*60}")
    print(f"📊 Total decks récupérés: {total_stats['total_fetched']}")
    print(f"💾 Total decks sauvegardés: {total_stats['total_saved']}")
    print(f"📦 Déjà en BDD (skip): {total_stats['skipped_existing']}")
    print(f"⏭️ Hors période: {total_stats['skipped_old']}")
    print(f"❌ Erreurs: {total_stats['skipped_error']}")

    # Echouer bruyamment : sans ca le workflow restait "success" pendant que
    # rien n'etait scrape (Brotli illisible, format abandonne), 13 jours durant.
    failures = []
    if total_stats["formats_abandoned"]:
        failures.append(f"{total_stats['formats_abandoned']} format(s) abandonne(s) (IDs existants non charges)")
    if total_stats["trophy_calls"] and total_stats["trophy_failures"] > total_stats["trophy_calls"] // 2:
        failures.append(f"{total_stats['trophy_failures']}/{total_stats['trophy_calls']} appels /api/trophies/ en echec")
    if failures:
        print("\n🚨 ECHEC DU SCRAPING : " + " ; ".join(failures))
        exit(1)
