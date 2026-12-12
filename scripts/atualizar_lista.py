import os
import re
import gzip
import urllib.request
import urllib.parse
import urllib.error
import collections
import json
import unicodedata
import sys
import concurrent.futures
import time
from datetime import datetime, timezone, timedelta

# Fuso horário de Campo Grande - MS (UTC-4)
FUSO_MS = timezone(timedelta(hours=-4))

# URLs oficiais do Catálogo Base (Saimo)
URL_CANAIS = "https://canais-saimo.pages.dev/catalogo.txt"
URL_DESATIVADAS = "https://saimo-tv.pages.dev/fontes-desativadas.json"
BASE_FILMES = "https://filmes-saimo.pages.dev/"
URL_FICHAS = BASE_FILMES + "fichas.txt"
URL_DESTAQUES = BASE_FILMES + "destaques.txt"
URL_DORAMAS = BASE_FILMES + "redeflix/links-doramas.txt"
URL_ANIMES = BASE_FILMES + "redeflix/links-animes.txt"

# RedeflixAPI (Catálogo completo de Séries em JSON)
URL_REDEFLIX_SERIES = "https://redeflixapi.my/list-tv-ids.txt"
BASE_REDEFLIX_SERIE_PLAYER = "https://redeflixapi.my/serie"

_fontes_desativadas_cache = None

def carregar_fontes_desativadas():
    global _fontes_desativadas_cache
    if _fontes_desativadas_cache is not None:
        return _fontes_desativadas_cache
    _fontes_desativadas_cache = {"desativado.invalid"}
    raw = baixar_texto(URL_DESATIVADAS)
    if raw:
        try:
            dados = json.loads(raw)
            for d in dados.get("desativados", []):
                if d and d.strip():
                    _fontes_desativadas_cache.add(d.strip().lower())
            print(f"Lista de bloqueio de segurança carregada: {len(_fontes_desativadas_cache)} domínios/regras.")
        except Exception as e:
            print(f"Aviso ao carregar fontes desativadas: {e}")
    return _fontes_desativadas_cache

def eh_fonte_desativada(url):
    if not url:
        return True
    u = url.lower()
    if "desativado.invalid" in u:
        return True
    bloqueados = carregar_fontes_desativadas()
    for b in bloqueados:
        if b in u:
            return True
    return False

# Caminhos
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, ".."))
OUTPUT_M3U = os.path.join(REPO_ROOT, "canais.m3u")              # Unificada
OUTPUT_AOVIVO = os.path.join(REPO_ROOT, "aovivo.m3u")          # Somente canais ao vivo
OUTPUT_VOD = os.path.join(REPO_ROOT, "vod.m3u")                # Filmes e Series
OUTPUT_RESTRITOS = os.path.join(REPO_ROOT, "restritos.txt")    # Canais Adultos +18 (com senha)
OUTPUT_ADULTOS = os.path.join(REPO_ROOT, "adultos.m3u")        # Lista M3U Adulto separada
OUTPUT_FICHAS = os.path.join(REPO_ROOT, "fichas.txt")          # Fichas salvas localmente
OUTPUT_CHANGELOG = os.path.join(REPO_ROOT, "atualizacoes.txt") # Relatório legível de novidades/removidos
SNAPSHOT_PATH = os.path.join(REPO_ROOT, "data", "snapshot_catalogo.json")
FILMES_M3U_IN = os.path.join(REPO_ROOT, "filmes.m3u")

ORDEM_CATEGORIAS_CANAIS = [
    "TV Aberta",
    "Filmes e Séries",
    "Esportes",
    "Jogos do Dia",
    "PPV",
    "24 Horas",
    "Infantil",
    "Documentários",
    "Notícias",
    "Religiosos",
    "Músicas",
    "Variedades",
    "Pluto TV"
]

def limpar_titulo_m3u(titulo):
    """Remove caracteres que quebram atributos M3U (aspas duplas, quebras de linha) e limpa espaços."""
    if not titulo:
        return ""
    t = titulo.replace('"', "'").replace("\r", " ").replace("\n", " ").strip()
    t = re.sub(r"\s+", " ", t).strip()
    return t

def _ler_resposta_texto(resp, max_bytes=None):
    """Lê resposta HTTP descompactando gzip automaticamente se necessário."""
    raw = resp.read(max_bytes) if max_bytes else resp.read()
    enc = (resp.headers.get("Content-Encoding") or "").lower()
    if "gzip" in enc or raw[:2] == b"\x1f\x8b":
        try:
            raw = gzip.decompress(raw)
        except Exception:
            pass
    return raw.decode("utf-8", errors="ignore")

def baixar_texto(url, tentativas=3, timeout=20):
    """Baixa texto HTTP com retentativas e backoff para evitar falhas pontuais ou rate-limit."""
    for tentativa in range(1, tentativas + 1):
        try:
            req = urllib.request.Request(
                url,
                headers={
                    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
                    "Accept": "*/*",
                    "Accept-Encoding": "gzip, identity",
                },
            )
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return _ler_resposta_texto(resp)
        except urllib.error.HTTPError as he:
            if he.code == 404:
                return ""
            if tentativa < tentativas:
                time.sleep(0.6 * tentativa)
            else:
                print(f"Aviso ao baixar {url}: HTTP {he.code}")
        except Exception as e:
            if tentativa < tentativas:
                time.sleep(0.6 * tentativa)
            else:
                print(f"Aviso ao baixar {url}: {e}")
    return ""

def normalizar_texto(texto):
    t = unicodedata.normalize("NFD", texto.strip().lower())
    t = "".join(c for c in t if unicodedata.category(c) != "Mn")
    t = re.sub(r'[^a-z0-9()]+', ' ', t)
    t = re.sub(r'\s+', ' ', t).strip()
    return t

def candidatos_busca(titulo):
    base = re.sub(r'\s*\((?:Dublado|Legendado|Opção|Nacional)[^)]*\)', '', titulo, flags=re.IGNORECASE).strip()
    cands = [base]
    sem_ano = re.sub(r'\s*\(\d{4}\)\s*$', '', base).strip()
    sem_prefixo = re.sub(r'^\s*\d{1,2}\s*[-–—.]\s*', '', sem_ano).strip()
    sem_sufixo = re.sub(r'\s+(?:\d{1,2}|0000)$', '', sem_prefixo).strip()
    for c in (sem_ano, sem_prefixo, sem_sufixo):
        if c and c not in cands:
            cands.append(c)
    return cands

_indice_fuzzy = {}
_cache_fuzzy = {}

def _buscar_fuzzy(fichas, titulo):
    import difflib
    if id(fichas) not in _indice_fuzzy:
        idx = collections.defaultdict(list)
        for k in fichas:
            if k:
                idx[k.split(" ")[0]].append(k)
        _indice_fuzzy.clear()
        _indice_fuzzy[id(fichas)] = idx
    chave = normalizar_texto(titulo)
    if chave in _cache_fuzzy:
        return _cache_fuzzy[chave]
    achado = None
    if len(chave) >= 8:
        pool = _indice_fuzzy[id(fichas)].get(chave.split(" ")[0], [])
        m = difflib.get_close_matches(chave, pool, n=1, cutoff=0.9)
        if m:
            achado = fichas[m[0]]
    _cache_fuzzy[chave] = achado
    return achado

def buscar_ficha(fichas, titulo):
    cands = candidatos_busca(titulo)
    for c in cands:
        info = fichas.get(normalizar_texto(c))
        if info:
            return info
    return _buscar_fuzzy(fichas, cands[-1])

def capa_padrao(titulo):
    return ""

# ---- Capas pelo TMDB ----
TMDB_API_KEY = os.environ.get("TMDB_API_KEY", "").strip() or "15d2ea6d0dc1d476efbca3eba2b9bbfb"
CACHE_CAPAS = os.path.join(REPO_ROOT, "data", "capas_cache.json")
_cache_capas = None

def _carregar_cache_capas():
    global _cache_capas
    if _cache_capas is None:
        try:
            with open(CACHE_CAPAS, "r", encoding="utf-8") as f:
                _cache_capas = json.load(f)
        except Exception:
            _cache_capas = {}
    return _cache_capas

def salvar_cache_capas():
    if _cache_capas is not None and TMDB_API_KEY:
        os.makedirs(os.path.dirname(CACHE_CAPAS), exist_ok=True)
        with open(CACHE_CAPAS, "w", encoding="utf-8") as f:
            json.dump(_cache_capas, f, ensure_ascii=False, indent=0, sort_keys=True)

def capa_tmdb(titulo):
    if not TMDB_API_KEY:
        return ""
    cache = _carregar_cache_capas()
    base = re.sub(r'\s*[([]\s*(?:leg|dub|dublado|legendado|dual|national|pt-br|pt-pt|eng|legendada|opção\s*\d*)\s*[)\]]', '', titulo, flags=re.IGNORECASE).strip()
    base = re.sub(r'\b(?:4K|UHD|HD|FHD|SD|BluRay|BDRip|WEB-DL|WEBRip|HDTV|DVDRip|CAM|HDR|SDR|Dublado|Legendado|Nacional|Opção\s*\d*)\b', '', base, flags=re.IGNORECASE).strip()
    ano = extrair_ano(base)
    nome = re.sub(r'\s*[([]\d{4}[)\]]\s*$', '', base).strip()
    nome = re.sub(r'^\s*\d{1,2}\s*[-–—.]\s*', '', nome).strip()
    chave = normalizar_texto(nome) + (f"|{ano}" if ano else "")
    if chave in cache:
        return cache[chave]
    poster = ""
    try:
        url = ("https://api.themoviedb.org/3/search/multi?include_adult=false&language=pt-BR&query="
               + urllib.parse.quote(nome) + "&api_key=" + TMDB_API_KEY)
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"}), timeout=8) as r:
            resultados = json.loads(r.read().decode("utf-8")).get("results", [])
        validos = [x for x in resultados if x.get("media_type") in ("movie", "tv") and x.get("poster_path") and not x.get("adult")]
        if ano:
            com_ano = [x for x in validos if str(x.get("release_date") or x.get("first_air_date") or "").startswith(str(ano))]
            validos = com_ano or validos
        if validos:
            poster = "https://image.tmdb.org/t/p/w342" + validos[0]["poster_path"]
        elif not validos and resultados:
            for x in resultados:
                if x.get("poster_path"):
                    poster = "https://image.tmdb.org/t/p/w342" + x["poster_path"]
                    break
    except Exception as e:
        print(f"Aviso TMDB ({nome}): {e}")
        return ""
    cache[chave] = poster
    return poster

def extrair_ano(texto):
    m = re.search(r'\((\d{4})\)', texto)
    return int(m.group(1)) if m else None

def ordenar_fontes_contingencia(urls):
    fontes_validas = [u.strip() for u in urls if u.strip().startswith('http') and not eh_fonte_desativada(u)]
    if not fontes_validas:
        return []
    def rank(u):
        u_low = u.strip().lower()
        if not u_low.startswith("http"):
            return -100
        if any(h in u_low for h in ["comprarebom.xyz", "45.172.0.116", "r2.dev"]):
            return 100
        if any(h in u_low for h in ["dbonline.tech-cdn.top", "vdcdpstop", "aponteiecair", "corruptx", "fenixhub", "apiflix"]):
            return 90
        if "saimo-tv.pages.dev/api/stream" in u_low:
            return 70
        if any(h in u_low for h in ["maximaimg.online", "mywallpaper", "pixel-sus"]):
            return 50
        if any(h in u_low for h in ["embedplayer2.xyz", "oneplayer.site"]):
            return 40
        if "redeflixapi.my" in u_low:
            return 35
        return 10
    fontes_ordenadas = sorted(fontes_validas, key=rank, reverse=True)
    return fontes_ordenadas[:2]

def carregar_fichas():
    raw = baixar_texto(URL_FICHAS)
    if raw and len(raw) > 500:
        with open(OUTPUT_FICHAS, "w", encoding="utf-8") as f:
            f.write(raw)
        print(f"fichas.txt salvo localmente ({len(raw)} bytes).")
    elif os.path.exists(OUTPUT_FICHAS):
        with open(OUTPUT_FICHAS, "r", encoding="utf-8", errors="ignore") as f:
            raw = f.read()
        print("Usando fichas.txt local como fallback.")

    fichas = {}
    fichas_por_tmdb = {}
    capa_base = "https://image.tmdb.org/t/p/w342"
    for line in raw.splitlines():
        if line.startswith("capa:"):
            capa_base = line.split(":", 1)[1].strip()
            continue
        if line.startswith("#") or not line.strip():
            continue
        parts = line.split("\t")
        if len(parts) >= 5:
            tipo, tit, tmdb_id, poster, generos = parts[0], parts[1], parts[2], parts[3], parts[4]
            tit = limpar_titulo_m3u(tit)
            if not tit:
                continue
            gens = [g.strip() for g in generos.split(",") if g.strip()]
            ano = extrair_ano(tit)
            tid_clean = tmdb_id.strip()
            info = {
                "tipo": tipo,
                "titulo": tit,
                "tmdb_id": tid_clean,
                "poster": f"{capa_base}{poster}" if poster else "",
                "generos": gens,
                "ano": ano
            }
            fichas[normalizar_texto(tit)] = info
            tit_sem_ano = re.sub(r'\s*\(\d{4}\)\s*$', '', tit)
            ch_sem = normalizar_texto(tit_sem_ano)
            if ch_sem not in fichas:
                fichas[ch_sem] = info
            if tid_clean and tipo in ("s", "tv", "serie"):
                fichas_por_tmdb[tid_clean] = info
    print(f"Fichas carregadas: {len(fichas)} entradas ({len(fichas_por_tmdb)} séries indexadas por TMDB ID).")
    return fichas, fichas_por_tmdb

def carregar_destaques():
    raw = baixar_texto(URL_DESTAQUES)
    destaques = collections.defaultdict(list)
    fila_atual = "Em alta"
    for line in raw.splitlines():
        if line.startswith("fila\t"):
            fila_atual = line.split("\t", 1)[1].strip()
        elif line.startswith("f\t") or line.startswith("s\t"):
            parts = line.split("\t")
            if len(parts) >= 2:
                tit = limpar_titulo_m3u(parts[1])
                if not tit:
                    continue
                destaques[fila_atual].append({
                    "titulo": tit,
                    "letra": parts[2].strip() if len(parts) > 2 else "",
                    "ano": extrair_ano(tit) or (int(parts[3]) if len(parts) > 3 and parts[3].isdigit() else None),
                    "chave_sem_ano": normalizar_texto(re.sub(r'\s*\(\d{4}\)\s*$', '', tit))
                })
    print(f"Destaques carregados: {len(destaques)} filas.")
    return destaques


def limpar_nome_canal(nome_bruto):
    n = limpar_titulo_m3u(nome_bruto)
    eh_24h = "[24h]" in n.lower() or "24 horas" in n.lower()
    if eh_24h:
        nome_sem_tag = re.sub(r'\[24h\]|\(24h\)', '', n, flags=re.IGNORECASE).strip()
        nome_sem_tag = re.sub(r'\s*\b(4k|uhd|fhd|hd|sd|h265|hevc|raw|plus)\b.*', '', nome_sem_tag, flags=re.IGNORECASE).strip()
        return f"[24H] {nome_sem_tag}"
    else:
        n_limpo = re.sub(r'\s*\b(4k|uhd|fhd|hd|sd|h265|hevc|raw|plus)\b.*', '', n, flags=re.IGNORECASE).strip()
        return n_limpo if n_limpo else n

def normalizar_nome_canal(nome):
    if not nome:
        return ""
    n = unicodedata.normalize("NFD", nome.lower())
    n = "".join(c for c in n if unicodedata.category(c) != "Mn")

    tags_unicas = []
    m_temp = re.findall(r'\b(?:s|t|temporada|season)\s*(\d+)\b', n)
    for t in m_temp:
        tags_unicas.append(f"s{int(t):02d}")
    m_pack = re.findall(r'\bpack\s*(\d+)\b', n)
    for p in m_pack:
        tags_unicas.append(f"pack{int(p):02d}")
    m_parte = re.findall(r'\b(?:parte|vol|volume|pt)\s*(\d+)\b', n)
    for p in m_parte:
        tags_unicas.append(f"pt{int(p):02d}")

    n = re.sub(r'\[.*?\]|\(.*?\)', ' ', n)
    n = re.sub(r'^\s*\d+[\s\-\.]+', '', n)
    n = re.sub(r'\b(4k|uhd|fhd|hd|sd|h265|hevc|raw|plus|\+|br|brazil|brasil|aovivo|ao vivo)\b', ' ', n)
    n = re.sub(r'[^a-z0-9]+', ' ', n).strip()

    if tags_unicas:
        n = f"{n} {' '.join(tags_unicas)}".strip()
    return n

def detectar_qualidade(texto_nome, url=""):
    t = f"{texto_nome} {url}".lower()
    if re.search(r"\b(?:4k|uhd|2160p?)\b", t):
        return "4K"
    if re.search(r"\b(?:fhd|full\s*hd|1080p?|1080i)\b", t):
        return "FHD"
    if re.search(r"\b(?:hd|720p?)\b", t):
        return "HD"
    if re.search(r"\b(?:sd|480p?|360p?|576p?|576i|lq|low)\b", t):
        return "SD"
    return ""

def tier_qualidade(f):
    q = (f.get("qualidade") or "").upper().strip()
    if not q:
        q = detectar_qualidade(f.get("nome_original", ""), f.get("url", ""))
        if q:
            f["qualidade"] = q
    if any(k in q for k in ["4K", "2160", "UHD", "FHD", "1080", "HD", "720"]):
        return 0
    elif any(k in q for k in ["SD", "480", "360", "576", "LQ", "LOW"]):
        return 2
    else:
        return 1

def eh_conteudo_adulto(nome, categoria=""):
    texto = f"{nome} {categoria}".lower().replace("adult swim", "")
    padrao = r'(?:^|[^a-z0-9])(?:adult|adulto|adultos|xxx|porn|porno|sexo|sex|erotic|erotico|hentai|playboy|sexy\s*hot|venus|sextreme|hustler|redlight|brazzers|private|for\s*man|penthouse|babes|dorcel)(?:[^a-z0-9]|$)|\+18|18\+'
    return bool(re.search(padrao, texto))

def eh_conteudo_gay_ou_trans(nome):
    texto = (nome or "").lower()
    padrao = r'(?:^|[^a-z0-9])(?:trans|travesti|shemale|ladyboy|crossdresser|homossexual|gay|glbt|lgbt|twink|bear|garotos|boys|for\s*man|men)(?:[^a-z0-9]|$)'
    return bool(re.search(padrao, texto))

def normalizar_categoria(cat, nome_canal=""):
    cat_str = (cat or "").strip()
    nome_str = (nome_canal or "").strip()
    c_low = cat_str.lower()
    n_low = nome_str.lower()

    if any(k in c_low for k in ["adult", "xxx", "porn", "porno", "sex", "+18", "18+"]) or any(k in n_low for k in ["+18", "18+", "playboy", "venus", "sextreme", "hustler"]):
        return "Adulto"
    if "[24h]" in n_low or re.search(r'\b24\s*h(?:oras)?\b|\b24/7\b|\[24h\]', n_low) or "24h" in c_low or "24 horas" in c_low:
        return "24 Horas"
    if "jogos do dia" in c_low or re.match(r"^\[\d{2}:\d{2}\]", nome_str):
        return "Jogos do Dia"
    if any(k in c_low for k in ["ppv", "pay-per-view", "reality", "combate", "ufc", "bjj"]) or any(k in n_low for k in ["fazenda", "bbb", "big brother", "reality", "combate", "ufc", "bjj stars", "furacao live", "onefootball", "mr. olympia", "barretos", "fcf tv"]):
        return "PPV"

    eh_universal_filme = "universal premiere" in n_low or "universal+" in n_low
    if not eh_universal_filme:
        termos_esporte_cat = ["esporte", "sport", "futebol", "espn", "sportv", "dazn", "nba", "campeonatos", "futsal", "premiere", "copa", "brasileirao", "liga"]
        termos_esporte_nome = [
            "premiere", "sportv", "espn", "dazn", "band sports", "bandsports", "tnt sports", "pfc",
            "copa do brasil", "brasileirao", "league cup", "nba league pass", "liga futsal",
            "canal goat", "goat", "cazetv", "caze tv", "ge tv", "canal off", "off 4k", "woohoo",
            "fish tv", "x sports", "n sports", "sportynet", "fifa+", "a bola", "benfica", "canal 11",
            "eleven"
        ]
        if any(k in c_low for k in termos_esporte_cat) or any(k in n_low for k in termos_esporte_nome):
            return "Esportes"

    termos_relig_cat = ["religio", "gospel", "catolico", "evangelico"]
    termos_relig_nome = ["aparecida", "pai eterno", "cancao nova", "canção nova", "evangelizar", "redavida", "rede vida", "redegospel", "rede gospel", "novo tempo", "boa vontade"]
    if any(k in c_low for k in termos_relig_cat) or any(k in n_low for k in termos_relig_nome) or re.search(r'\b(?:rit|impd)\b', n_low):
        return "Religiosos"

    termos_notic_cat = ["noticia", "news", "jornal", "cnn", "bandnews", "globonews"]
    termos_notic_nome = ["globonews", "globo news", "cnn brasil", "bandnews", "band news", "jovem pan news", "record news", "sbt news", "cnbc brasil", "canal uol", "france 24", "tvideonews"]
    if any(k in c_low for k in termos_notic_cat) or any(k in n_low for k in termos_notic_nome):
        return "Notícias"

    termos_inf_cat = ["infantil", "infantis", "kids", "desenho", "animacao", "anime"]
    termos_inf_nome = ["cartoon", "gloob", "nickelodeon", "nick jr", "disney jr", "discovery kids", "tooncast", "boomerang", "dumdum", "nickonline", "nicktoons", "tv rá tim bum", "tv ra tim bum", "anime channel", "otaku sign", "geekdot", "loading", "zoomoo"]
    if any(k in c_low for k in termos_inf_cat) or any(k in n_low for k in termos_inf_nome):
        return "Infantil"

    termos_doc_cat = ["doc", "discovery", "history", "animal", "geographic"]
    termos_doc_nome = ["discovery channel", "discovery theater", "discovery turbo", "discovery science", "discovery id", "discovery home", "discovery world", "discovery h&h", "history", "history 2", "animal planet", "nat geo", "national geographic", "curta", "h2 4k", "id 4k"]
    if any(k in c_low for k in termos_doc_cat) or any(k in n_low for k in termos_doc_nome):
        return "Documentários"

    termos_mus_cat = ["musica", "music", "mtv", "multishow", "bis"]
    termos_mus_nome = ["multishow", "bis", "mtv", "trace", "music box brazil", "now rock", "retro music", "top tv"]
    if any(k in c_low for k in termos_mus_cat) or any(k in n_low for k in termos_mus_nome):
        return "Músicas"

    termos_film_cat = ["filme", "serie", "cinema", "telecine", "hbo", "paramount", "disney", "prime video", "apple tv", "max", "legendado"]
    termos_film_nome = ["telecine", "hbo", "megapix", "tnt", "space", "axn", "warner", "universal tv", "paramount", "sony", "cinemax", "usa network", "studio universal", "universal premiere", "canal brasil", "eurochannel", "film&arts", "syfy", "tcm", "runtime", "moviesphere", "classique faroeste", "tv clássicos", "amc"]
    if any(k in c_low for k in termos_film_cat) or any(k in n_low for k in termos_film_nome):
        return "Filmes e Séries"

    termos_aberta_cat = ["aberto", "aberta", "local", "nacional", "globo", "record", "sbt", "band"]
    termos_aberta_nome = ["globo", "record", "sbt", "bandeirantes", "band ", "band tv", "cultura", "redetv", "rede tv", "tv brasil", "canal gov", "tv justica", "tv justiça", "tv senado", "canal educacao", "futura", "tv a critica", "tv gazeta", "rede brasil", "playtv", "tv uniao", "tve bahia"]
    if any(k in c_low for k in termos_aberta_cat) or any(k in n_low for k in termos_aberta_nome):
        return "TV Aberta"

    if "pluto" in c_low:
        return "Pluto TV"

    if any(k in c_low for k in ["4k", "fhdr", "uhd", "legendado", "legendados"]):
        return "Variedades"

    limpo = re.sub(r"^canais\s*\|\s*", "", cat_str, flags=re.IGNORECASE).strip()
    return limpo if limpo else "Variedades"

def extrair_credenciais_xtream(url):
    try:
        p = urllib.parse.urlparse(url)
        qs = urllib.parse.parse_qs(p.query)
        user = qs.get("username", [""])[0]
        pwd = qs.get("password", [""])[0]
        if user and pwd:
            base = f"{p.scheme}://{p.netloc}"
            return {"base": base, "user": user, "pwd": pwd}
    except Exception:
        pass
    return None

def mascarar_url_log(url):
    try:
        parsed = urllib.parse.urlparse(url)
        host = parsed.netloc or url
        return f"{parsed.scheme}://{host}{parsed.path}" if parsed.scheme else host
    except Exception:
        return "servidor"

def testar_servidor_lista(url):
    url = url.strip()
    if not url.startswith(("http://", "https://")):
        return (False, "URL inválida (precisa começar com http:// ou https://)", 99999.0)

    ua_browser = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
    motivo_xtream = ""

    t0 = time.perf_counter()
    xtream = extrair_credenciais_xtream(url)
    if xtream:
        base = xtream["base"]
        user = xtream["user"]
        pwd = xtream["pwd"]
        api_url = f"{base}/player_api.php?username={urllib.parse.quote(user)}&password={urllib.parse.quote(pwd)}"
        try:
            req = urllib.request.Request(
                api_url,
                headers={"User-Agent": ua_browser, "Accept": "application/json, */*", "Accept-Encoding": "gzip, identity"},
            )
            with urllib.request.urlopen(req, timeout=10.0) as r:
                raw = _ler_resposta_texto(r, 32768).strip()
            elapsed = (time.perf_counter() - t0) * 1000.0
            if not raw:
                motivo_xtream = "API Xtream retornou resposta vazia"
            elif raw.startswith("<"):
                motivo_xtream = "API Xtream retornou HTML (possível bloqueio de IP de datacenter)"
            else:
                data = json.loads(raw)
                uinfo = data.get("user_info", {})
                auth = str(uinfo.get("auth", "0"))
                status = str(uinfo.get("status", "")).lower()
                if auth == "1" and status == "active":
                    return (True, f"Xtream ativo ({round(elapsed)}ms)", elapsed)
                return (False, f"Conta inativa ou expirada (status={status or 'inválido'})", elapsed)
        except urllib.error.HTTPError as he:
            motivo_xtream = f"API Xtream retornou HTTP {he.code}"
        except Exception as e:
            motivo_xtream = f"API Xtream falhou ({type(e).__name__})"

    try:
        t1 = time.perf_counter()
        req = urllib.request.Request(
            url,
            headers={"User-Agent": ua_browser, "Accept": "*/*", "Accept-Encoding": "gzip, identity"},
        )
        with urllib.request.urlopen(req, timeout=12.0) as r:
            amostra = _ler_resposta_texto(r, 65536).strip()
        elapsed = (time.perf_counter() - t1) * 1000.0
        if "#EXTINF" in amostra or "#EXTM3U" in amostra:
            return (True, f"Lista M3U ativa ({round(elapsed)}ms)", elapsed)
        if not amostra:
            det = "Servidor retornou resposta vazia (0 bytes)"
        elif amostra.startswith("<"):
            det = "Servidor retornou página HTML (possível bloqueio de IP de datacenter/região)"
        else:
            det = "Resposta recebida não é uma lista M3U válida"
        if motivo_xtream:
            det = f"{motivo_xtream} | Fallback M3U: {det}"
        return (False, det, elapsed)
    except urllib.error.HTTPError as he:
        det = f"HTTP {he.code} ao baixar lista"
        if motivo_xtream:
            det = f"{motivo_xtream} | Fallback M3U: {det}"
        return (False, det, 99999.0)
    except Exception as e:
        det = f"Servidor inacessível ({type(e).__name__})"
        if motivo_xtream:
            det = f"{motivo_xtream} | Fallback M3U: {det}"
        return (False, det, 99999.0)

def processar_listas_recebidas_painel():
    bruto = os.environ.get("NOVAS_LISTAS_PAINEL", "").strip()
    if not bruto:
        return

    candidatas = []
    for linha in re.split(r"[\r\n,]+", bruto):
        u = linha.strip()
        if u and u not in candidatas:
            candidatas.append(u)

    if not candidatas:
        return

    caminho_extras = os.path.join(REPO_ROOT, "data", "listas_extras.txt")
    existentes = set()
    if os.path.exists(caminho_extras):
        with open(caminho_extras, "r", encoding="utf-8", errors="ignore") as f:
            for l in f:
                s = l.strip()
                if s and not s.startswith("#"):
                    existentes.add(s)

    adicionadas = []
    duplicadas = []
    rejeitadas = []
    detalhes = []

    print(f"Recebidas {len(candidatas)} lista(s) do painel do celular. Testando servidores...")
    for url in candidatas:
        label = mascarar_url_log(url)
        if url in existentes:
            duplicadas.append(label)
            detalhes.append({"servidor": label, "status": "duplicada", "detalhe": "Já está na lista mestre"})
            continue

        ok, motivo, lat_ms = testar_servidor_lista(url)
        if ok:
            existentes.add(url)
            adicionadas.append(url)
            detalhes.append({"servidor": label, "status": "adicionada", "detalhe": motivo, "latencia_ms": round(lat_ms, 1)})
        else:
            rejeitadas.append(label)
            detalhes.append({"servidor": label, "status": "offline", "detalhe": motivo})

    if adicionadas:
        os.makedirs(os.path.dirname(caminho_extras), exist_ok=True)
        precisa_quebra = False
        if os.path.exists(caminho_extras):
            with open(caminho_extras, "rb") as fb:
                conteudo = fb.read()
                precisa_quebra = len(conteudo) > 0 and not conteudo.endswith(b"\n")
        with open(caminho_extras, "a", encoding="utf-8") as f:
            if precisa_quebra:
                f.write("\n")
            for u in adicionadas:
                f.write(u + "\n")

    resumo = {
        "data": datetime.now(FUSO_MS).strftime("%d/%m/%Y %H:%M:%S (MS)"),
        "testadas": len(candidatas),
        "adicionadas": len(adicionadas),
        "duplicadas": len(duplicadas),
        "rejeitadas": len(rejeitadas),
        "detalhes": detalhes,
    }
    caminho_resumo = os.path.join(REPO_ROOT, "data", "ultimo_envio_painel.json")
    os.makedirs(os.path.dirname(caminho_resumo), exist_ok=True)
    with open(caminho_resumo, "w", encoding="utf-8") as f:
        json.dump(resumo, f, indent=2, ensure_ascii=False)

def carregar_e_fundir_listas_extras(canais_por_cat, canais_adultos=None):
    if canais_adultos is None:
        canais_adultos = []

    caminho_arquivo = os.path.join(REPO_ROOT, "data", "listas_extras.txt")
    urls_para_processar = []

    if os.path.exists(caminho_arquivo):
        with open(caminho_arquivo, "r", encoding="utf-8", errors="ignore") as f:
            for linha in f:
                l = linha.strip()
                if l and not l.startswith("#"):
                    urls_para_processar.append(l)

    env_url = os.environ.get("M3U_EXTRA_URL", "").strip()
    if env_url:
        for u in env_url.split(","):
            u_clean = u.strip()
            if u_clean and u_clean not in urls_para_processar:
                urls_para_processar.append(u_clean)

    print(f"Carregando e fundindo {len(urls_para_processar)} lista(s) extra(s)...")

    aliases = {
        "globo sao paulo": "globo sp",
        "globo rio": "globo rj",
        "globo minas": "globo mg",
        "globo brasilia": "globo df",
        "sportv 1": "sportv",
        "premiere club": "premiere",
        "espn 1": "espn"
    }

    mapa_canais = {}
    ordem_global = 9000
    for cat, lista in canais_por_cat.items():
        for ch in lista:
            norm = normalizar_nome_canal(ch["nome"])
            if norm:
                norm = aliases.get(norm, norm)
                mapa_canais[norm] = ch

    mapa_adultos = {}
    ordem_global_adulto = 9500
    for ch in canais_adultos:
        norm = normalizar_nome_canal(ch["nome"])
        if norm:
            mapa_adultos[norm] = ch

    total_adicionados = 0
    total_adultos = 0

    caminho_desenhos_ativos = os.path.join(REPO_ROOT, "data", "desenhos_ativos.json")
    desenhos_ativos_set = set()
    if os.path.exists(caminho_desenhos_ativos):
        try:
            with open(caminho_desenhos_ativos, "r", encoding="utf-8") as f:
                desenhos_ativos_set = set(json.load(f))
        except Exception:
            pass

    for item in urls_para_processar:
        xtream_info = extrair_credenciais_xtream(item)
        if xtream_info:
            base = xtream_info["base"]
            user = xtream_info["user"]
            pwd = xtream_info["pwd"]
            try:
                import hashlib
                cache_key = hashlib.md5(f"{base}|{user}".encode("utf-8")).hexdigest()[:10]
                cache_file = os.path.join(REPO_ROOT, "data", f"xtream_cache_{cache_key}.json")
                legacy_cache = os.path.join(REPO_ROOT, "data", "xtream_cache.json")
                cat_map = {}
                streams = []

                target_cache = cache_file if os.path.exists(cache_file) else (legacy_cache if os.path.exists(legacy_cache) else None)
                if target_cache:
                    try:
                        with open(target_cache, "r", encoding="utf-8") as cf:
                            cache_data = json.load(cf)
                            cat_map = cache_data.get("categories", {})
                            streams = cache_data.get("streams", [])
                    except Exception:
                        pass

                if not streams:
                    url_cat = f"{base}/player_api.php?username={urllib.parse.quote(user)}&password={urllib.parse.quote(pwd)}&action=get_live_categories"
                    texto_cat = baixar_texto(url_cat)
                    if texto_cat:
                        try:
                            for c in json.loads(texto_cat):
                                cat_map[str(c.get("category_id"))] = c.get("category_name", "")
                        except Exception:
                            pass

                    url_live = f"{base}/player_api.php?username={urllib.parse.quote(user)}&password={urllib.parse.quote(pwd)}&action=get_live_streams"
                    texto_live = baixar_texto(url_live)
                    if texto_live:
                        try:
                            streams = json.loads(texto_live)
                            if streams:
                                os.makedirs(os.path.dirname(cache_file), exist_ok=True)
                                with open(cache_file, "w", encoding="utf-8") as cf:
                                    json.dump({"categories": cat_map, "streams": streams}, cf, ensure_ascii=False)
                        except Exception:
                            pass

                if not streams:
                    continue

                for s in streams:
                    nome_canal = limpar_titulo_m3u(s.get("name", ""))
                    sid = s.get("stream_id")
                    if not nome_canal or not sid:
                        continue
                    logo_canal = s.get("stream_icon", "").strip()
                    cat_id = str(s.get("category_id", ""))
                    cat_bruta = cat_map.get(cat_id, "") or "Variedades"
                    url_canal = f"{base}/live/{user}/{pwd}/{sid}.m3u8"

                    is_adult = (cat_id == "12") or ("adult" in cat_bruta.lower()) or eh_conteudo_adulto(nome_canal, cat_bruta)
                    qual_detectada = detectar_qualidade(nome_canal, url_canal)

                    if is_adult:
                        if eh_conteudo_gay_ou_trans(nome_canal):
                            continue
                        norm = normalizar_nome_canal(nome_canal)
                        if norm in mapa_adultos:
                            ch_alvo = mapa_adultos[norm]
                            urls_existentes = {f["url"].lower().strip() for f in ch_alvo["fontes"]}
                            if url_canal.lower().strip() not in urls_existentes:
                                ch_alvo["fontes"].append({
                                    "url": url_canal, "referer": "", "agente": "Mozilla/5.0",
                                    "qualidade": qual_detectada, "nome_original": nome_canal,
                                    "ativo": True, "latencia_ms": 110.0
                                })
                        else:
                            novo_ch = {
                                "nome": nome_canal, "categoria": "Adulto", "logo": logo_canal,
                                "fontes": [{
                                    "url": url_canal, "referer": "", "agente": "Mozilla/5.0",
                                    "qualidade": qual_detectada, "nome_original": nome_canal,
                                    "ativo": True, "latencia_ms": 110.0
                                }],
                                "ordem": ordem_global_adulto
                            }
                            ordem_global_adulto += 1
                            canais_adultos.append(novo_ch)
                            mapa_adultos[norm] = novo_ch
                            total_adultos += 1
                        continue

                    if (cat_id == "294") or eh_fonte_legendada(nome_canal) or eh_canal_portugal(nome_canal, cat_bruta):
                        continue

                    eh_24h_desenho = (
                        (str(cat_id) in ["3997", "3996"]) or
                        (("24h" in cat_bruta.lower() or "[24h]" in nome_canal.lower()) and any(k in cat_bruta.lower() or k in nome_canal.lower() for k in ["desenho", "anime", "animacao"]))
                    )
                    if not eh_24h_desenho:
                        continue

                    nome_final = limpar_nome_canal(nome_canal)
                    if desenhos_ativos_set and (nome_final not in desenhos_ativos_set and nome_canal not in desenhos_ativos_set):
                        continue

                    norm = normalizar_nome_canal(nome_canal)
                    norm = aliases.get(norm, norm)
                    if norm in mapa_canais:
                        continue

                    novo_ch = {
                        "nome": limpar_nome_canal(nome_canal),
                        "categoria": "24 Horas",
                        "logo": logo_canal,
                        "fontes": [{
                            "url": url_canal, "referer": "", "agente": "Mozilla/5.0",
                            "qualidade": qual_detectada, "legendado": False,
                            "nome_original": nome_canal, "ativo": False, "latencia_ms": 110.0
                        }],
                        "ordem": ordem_global,
                        "origem_usuario": True
                    }
                    ordem_global += 1
                    canais_por_cat["24 Horas"].append(novo_ch)
                    mapa_canais[norm] = novo_ch
                    total_adicionados += 1
                continue
            except Exception as e:
                print(f"Erro ao processar Xtream {item}: {e}")

        conteudo = ""
        if os.path.exists(item):
            with open(item, "r", encoding="utf-8", errors="ignore") as f:
                conteudo = f.read()
        elif item.startswith("http://") or item.startswith("https://"):
            conteudo = baixar_texto(item)
        else:
            rel = os.path.join(REPO_ROOT, item)
            if os.path.exists(rel):
                with open(rel, "r", encoding="utf-8", errors="ignore") as f:
                    conteudo = f.read()

        if not conteudo:
            continue

        linhas = conteudo.splitlines()
        extinf_atual = None
        ref_atual = ""
        ua_atual = ""

        for linha in linhas:
            l = linha.strip()
            if not l:
                continue
            if l.startswith("#EXTINF:"):
                extinf_atual = l
                ref_atual = ""
                ua_atual = ""
            elif l.startswith("#EXTVLCOPT:http-referrer="):
                ref_atual = l.split("=", 1)[1].strip()
            elif l.startswith("#EXTVLCOPT:http-user-agent="):
                ua_atual = l.split("=", 1)[1].strip()
            elif l.startswith("http://") or l.startswith("https://"):
                url_canal = l
                u_low = url_canal.lower()
                if any(k in u_low for k in ["/movie/", "/series/", ".mp4", ".mkv", ".avi"]):
                    extinf_atual = None
                    continue

                if extinf_atual:
                    m_tvg_name = re.search(r'tvg-name="([^"]*)"', extinf_atual, re.IGNORECASE)
                    m_group = re.search(r'group-title="([^"]*)"', extinf_atual, re.IGNORECASE)
                    m_logo = re.search(r'tvg-logo="([^"]*)"', extinf_atual, re.IGNORECASE)

                    pos_virgula = extinf_atual.rfind(",")
                    titulo_extinf = extinf_atual[pos_virgula+1:].strip() if pos_virgula != -1 else ""

                    nome_canal = limpar_titulo_m3u((m_tvg_name.group(1) if m_tvg_name else "") or titulo_extinf or "Canal")
                    cat_canal = (m_group.group(1).strip() if m_group else "") or "Variedades"
                    logo_canal = (m_logo.group(1).strip() if m_logo else "")

                    is_adult = ("adult" in cat_canal.lower()) or eh_conteudo_adulto(nome_canal, cat_canal)
                    qual_detectada = detectar_qualidade(nome_canal, url_canal)

                    if is_adult:
                        if eh_conteudo_gay_ou_trans(nome_canal):
                            continue
                        norm = normalizar_nome_canal(nome_canal)
                        if norm in mapa_adultos:
                            ch_alvo = mapa_adultos[norm]
                            urls_existentes = {f["url"].lower().strip() for f in ch_alvo["fontes"]}
                            if url_canal.lower().strip() not in urls_existentes:
                                ch_alvo["fontes"].append({
                                    "url": url_canal, "referer": ref_atual, "agente": ua_atual,
                                    "qualidade": qual_detectada, "nome_original": nome_canal
                                })
                        else:
                            novo_ch = {
                                "nome": nome_canal, "categoria": "Adulto", "logo": logo_canal,
                                "fontes": [{
                                    "url": url_canal, "referer": ref_atual, "agente": ua_atual,
                                    "qualidade": qual_detectada, "nome_original": nome_canal
                                }],
                                "ordem": ordem_global_adulto
                            }
                            ordem_global_adulto += 1
                            canais_adultos.append(novo_ch)
                            mapa_adultos[norm] = novo_ch
                            total_adultos += 1
                    else:
                        cat_normalizada = normalizar_categoria(cat_canal, nome_canal)
                        eh_24h_desenho = (
                            (cat_normalizada == "24 Horas" or "[24h]" in nome_canal.lower()) and
                            any(k in cat_canal.lower() or k in nome_canal.lower() for k in ["desenho", "anime", "animacao"])
                        )
                        if not eh_24h_desenho:
                            continue

                        nome_final = limpar_nome_canal(nome_canal)
                        if desenhos_ativos_set and (nome_final not in desenhos_ativos_set and nome_canal not in desenhos_ativos_set):
                            continue
                        norm = normalizar_nome_canal(nome_canal)
                        norm = aliases.get(norm, norm)
                        if norm in mapa_canais:
                            continue
                        novo_ch = {
                            "nome": limpar_nome_canal(nome_canal),
                            "categoria": "24 Horas",
                            "logo": logo_canal,
                            "fontes": [{
                                "url": url_canal, "referer": ref_atual, "agente": ua_atual,
                                "qualidade": qual_detectada, "nome_original": nome_canal,
                                "ativo": False, "latencia_ms": 110.0
                            }],
                            "ordem": ordem_global,
                            "origem_usuario": True
                        }
                        ordem_global += 1
                        canais_por_cat["24 Horas"].append(novo_ch)
                        mapa_canais[norm] = novo_ch
                        total_adicionados += 1

                extinf_atual = None

    print(f"Fusão de listas extras concluída: {total_adicionados} novos canais 24h, {total_adultos} canais adultos.")
    return canais_por_cat, canais_adultos

def processar_canais():
    texto_bruto = baixar_texto(URL_CANAIS)
    linhas = texto_bruto.splitlines()
    canais_por_cat = collections.defaultdict(list)
    canais_adultos = []

    canal_atual = None
    categoria_atual = "Geral"
    logo_atual = ""
    fontes = []
    fonte_atual = None
    ordem_global = 0

    def salvar_canal():
        nonlocal ordem_global
        if not canal_atual or not fontes:
            return
        fontes_validas = [f for f in fontes if not eh_fonte_desativada(f["url"])]
        if not fontes_validas:
            return
        for f in fontes_validas:
            u_low = f["url"].lower()
            if any(k in u_low for k in ["s25-cloudfront-net", "cdn8embed", "cdn9embed", "cdn10embed", "playerembedcanais"]) and not f.get("referer"):
                f["referer"] = "https://playerembedcanais.site/"
                f["agente"] = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36"
        
        is_adult = eh_conteudo_adulto(canal_atual, categoria_atual)
        cat_normalizada = normalizar_categoria(categoria_atual, canal_atual)
        cat_final = "Adulto" if is_adult else cat_normalizada
        item_canal = {
            "nome": canal_atual,
            "categoria": cat_final,
            "logo": logo_atual,
            "fontes": fontes_validas,
            "ordem": ordem_global,
            "origem_saimo": True
        }
        ordem_global += 1
        if is_adult:
            if not eh_conteudo_gay_ou_trans(canal_atual):
                canais_adultos.append(item_canal)
        else:
            canais_por_cat[cat_final].append(item_canal)

    for linha in linhas:
        l = linha.strip()
        if not l or l.startswith("#"):
            continue
        pos = l.find(":")
        if pos == -1:
            continue
        chave = l[:pos].strip().lower()
        valor = l[pos + 1:].strip()

        if chave == "canal":
            salvar_canal()
            canal_atual = limpar_titulo_m3u(re.sub(r'(?i)\bsaimo\b', '', valor))
            categoria_atual = "Geral"
            logo_atual = ""
            fontes = []
            fonte_atual = None
        elif chave == "categoria":
            categoria_atual = valor
        elif chave == "logo":
            logo_atual = valor
        elif chave == "fonte":
            qual_detectada = detectar_qualidade(canal_atual, valor)
            fonte_atual = {"url": valor, "referer": "", "agente": "", "qualidade": qual_detectada, "nome_original": canal_atual}
            fontes.append(fonte_atual)
        elif chave == "referer" and fonte_atual:
            fonte_atual["referer"] = valor
        elif chave == "agente" and fonte_atual:
            fonte_atual["agente"] = valor
        elif chave == "qualidade" and fonte_atual:
            if valor.strip():
                fonte_atual["qualidade"] = valor.strip()

    salvar_canal()
    canais_por_cat, canais_adultos = carregar_e_fundir_listas_extras(canais_por_cat, canais_adultos)
    return canais_por_cat, canais_adultos

def formatar_canais_m3u(canais_por_cat):
    resultado = []
    todas_categorias = [c for c in ORDEM_CATEGORIAS_CANAIS if c in canais_por_cat]
    outras_categorias = [c for c in sorted(canais_por_cat.keys()) if c not in ORDEM_CATEGORIAS_CANAIS]
    ordem_final = todas_categorias + outras_categorias

    total_canais = 0
    total_links = 0
    numero_canal = 1

    for cat in ordem_final:
        lista_canais = canais_por_cat[cat]
        lista_canais.sort(key=lambda x: x.get("ordem", 0))

        for ch in lista_canais:
            total_canais += 1
            num_fontes = len(ch["fontes"])
            chno_attr = f' tvg-chno="{numero_canal}"'
            for idx, f in enumerate(ch["fontes"]):
                total_links += 1
                sufixo = f" (Opção {idx + 1})" if num_fontes > 1 else ""
                nome_final = ch["nome"] + sufixo
                logo_attr = f' tvg-logo="{ch["logo"]}"' if ch["logo"] else ""
                group_attr = f' group-title="{cat}"'
                
                ref = f.get("referer", "").strip()
                ua = f.get("agente", "").strip() or "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
                
                header_attrs = ""
                if ref:
                    header_attrs += f' http-referrer="{ref}"'
                if f.get("agente"):
                    header_attrs += f' http-user-agent="{ua}"'

                resultado.append(f'#EXTINF:-1{chno_attr} tvg-name="{ch["nome"]}" tvg-type="live"{logo_attr}{group_attr}{header_attrs},{nome_final}')

                if ref:
                    resultado.append(f'#EXTVLCOPT:http-referrer={ref}')
                    resultado.append(f'#EXTVLCOPT:http-user-agent={ua}')
                    resultado.append(f'#EXTHTTP:{{"Referer":"{ref}","User-Agent":"{ua}"}}')

                resultado.append(f["url"])
            numero_canal += 1

    print(f"Canais organizados: {total_canais} canais ({total_links} links ativos em {len(ordem_final)} categorias).")
    return resultado

def formatar_agrupamento_temporadas(dados_agrupados, grupo_nome_singular, fichas):
    linhas_dub = []
    linhas_leg = []

    for titulo in sorted(dados_agrupados.keys()):
        titulo_limpo = limpar_titulo_m3u(titulo)
        if not titulo_limpo:
            continue
        por_versao = dados_agrupados[titulo]
        for v_code in ["dub", "leg"]:
            if v_code not in por_versao:
                continue
            por_temp = por_versao[v_code]
            eh_dub = (v_code == "dub")
            v_extenso = "Dublado" if eh_dub else "Legendado"

            if grupo_nome_singular.lower() == "série":
                grupo = "Séries Dubladas" if eh_dub else "Séries Legendadas"
            elif grupo_nome_singular.lower() == "dorama":
                grupo = "Doramas Dublados" if eh_dub else "Doramas Legendados"
            else:
                grupo = "Animes Dublados" if eh_dub else "Animes Legendados"

            ch_busca = normalizar_texto(re.sub(r'\s*\(\d{4}\)\s*$', '', titulo_limpo))
            ficha = fichas.get(normalizar_texto(titulo_limpo)) or fichas.get(ch_busca)
            poster_padrao = (ficha["poster"] if ficha else "") or capa_tmdb(titulo_limpo) or capa_padrao(titulo_limpo)

            dest_lista = linhas_dub if eh_dub else linhas_leg

            for temp in sorted(por_temp.keys()):
                eps = por_temp[temp]
                if not eps:
                    continue
                eps.sort(key=lambda x: x[0])
                poster_temp = eps[0][1] or poster_padrao

                for ep_num, poster_ep, fontes in eps:
                    s_tag = f"S{temp:02d}E{ep_num:02d}"
                    tvg_name = f"{titulo_limpo} ({v_extenso}) {s_tag}"
                    poster_final = poster_ep or poster_temp
                    logo_ep_str = f' tvg-logo="{poster_final}"' if poster_final else ""
                    num_fontes = len(fontes)

                    for idx_f, url_f in enumerate(fontes):
                        sufixo_opcao = f" (Opção {idx_f + 1})" if num_fontes > 1 else ""
                        nome_ep = f"{titulo_limpo} ({v_extenso}) - T{temp:02d}E{ep_num:02d} - Episódio {ep_num:02d}{sufixo_opcao}"
                        ep_extinf = f'#EXTINF:-1 tvg-name="{tvg_name}" tvg-type="movie"{logo_ep_str} group-title="{grupo}",{nome_ep}'
                        dest_lista.append((ep_extinf, url_f))

    linhas_finais = []
    for ext, u in linhas_dub:
        linhas_finais.append(ext)
        linhas_finais.append(u)
    for ext, u in linhas_leg:
        linhas_finais.append(ext)
        linhas_finais.append(u)

    return linhas_finais, len(linhas_dub), len(linhas_leg)

def extrair_filmes_banco(destaques, fichas):
    """Baixa todos os filmes diretamente dos arquivos fatiados do Saimo (filmes-saimo.pages.dev)."""
    print("Baixando filmes diretamente da base online (filmes-saimo.pages.dev)...")
    em_alta_list = destaques.get("Em alta", [])
    lancamentos_list = destaques.get("Lançamentos de 2026", [])

    letras = ["#"] + [chr(c) for c in range(ord("a"), ord("z") + 1)]
    filmes_por_grupo = collections.defaultdict(list)
    titulos_coletados = set()
    total_links = 0

    for letra in letras:
        letra_enc = "%23" if letra == "#" else letra
        conteudo = baixar_texto(f"{BASE_FILMES}filmes-{letra_enc}.txt")
        if not conteudo:
            continue

        blocos = [conteudo]
        pedacos = set()
        for l in conteudo.splitlines():
            cols = l.split("\t")
            if len(cols) >= 3 and cols[2].strip().isdigit() and not l.startswith("@"):
                pedacos.add(int(cols[2].strip()))
        for p in sorted(pedacos):
            sub = baixar_texto(f"{BASE_FILMES}filmes-{letra_enc}-{p}.txt")
            if sub:
                blocos.append(sub)

        for bloco in blocos:
            atual_tit = None
            for raw_l in bloco.splitlines():
                l = raw_l.strip()
                if not l:
                    continue
                if l.startswith("@"):
                    atual_tit = limpar_titulo_m3u(l[1:].split("\t")[0])
                    if not atual_tit:
                        atual_tit = None
                elif atual_tit:
                    parts = l.split("\t")
                    if len(parts) >= 4:
                        v_code = parts[2].strip().lower()
                        urls_raw = parts[3]
                    elif len(parts) >= 2 and ("http" in parts[1]):
                        v_code = parts[0].strip().lower()
                        urls_raw = parts[1]
                    else:
                        continue

                    urls = [u.strip() for u in urls_raw.split(",") if u.strip()]
                    fontes = ordenar_fontes_contingencia(urls)
                    if not fontes:
                        continue

                    eh_dub = v_code.startswith("dub")
                    v_extenso = "Dublado" if eh_dub else "Legendado"
                    ano_titulo = extrair_ano(atual_tit)
                    chave_com_ano = normalizar_texto(atual_tit)
                    chave_sem_ano = normalizar_texto(re.sub(r'\s*\(\d{4}\)\s*$', '', atual_tit))

                    info = fichas.get(chave_com_ano) or fichas.get(chave_sem_ano) or buscar_ficha(fichas, atual_tit)
                    poster = (info["poster"] if info else "") or capa_tmdb(atual_tit) or ""
                    generos = info["generos"] if info else []
                    ano_final = ano_titulo or (info.get("ano") if info else None)

                    pode_ser_2026 = (ano_final == 2026) or (ano_final is None and "2026" in atual_tit)
                    if pode_ser_2026 and any(item["chave_sem_ano"] == chave_sem_ano for item in lancamentos_list):
                        grupo = "Filmes - Lançamentos 2026"
                    elif any(item["chave_sem_ano"] == chave_sem_ano for item in em_alta_list):
                        grupo = "Filmes - Em Alta"
                    elif generos:
                        grupo = f"Filmes - {generos[0].capitalize()}"
                    else:
                        grupo = "Filmes - Geral"

                    logo_str = f' tvg-logo="{poster}"' if poster else ""
                    titulos_coletados.add(atual_tit)
                    for idx_f, u_f in enumerate(fontes):
                        suf_op = f" (Opção {idx_f + 1})" if len(fontes) > 1 else ""
                        tit_exib = f"{atual_tit} ({v_extenso}){suf_op}"
                        ext = f'#EXTINF:-1 tvg-name="{atual_tit}" tvg-type="movie"{logo_str} group-title="{grupo}",{tit_exib}'
                        filmes_por_grupo[grupo].append((ext, u_f))
                        total_links += 1

    print(f"Filmes online coletados: {len(titulos_coletados)} filmes ({total_links} links).")
    return filmes_por_grupo, titulos_coletados

def extrair_todos_animes_banco(fichas):
    """Baixa TODOS os animes disponíveis em links-animes.txt (Saimo)."""
    print("Processando banco completo de Animes (Saimo)...")
    raw = baixar_texto(URL_ANIMES)
    if not raw:
        return [], set(), set()

    dados_animes = collections.defaultdict(lambda: collections.defaultdict(lambda: collections.defaultdict(list)))
    atual_anime = None
    poster_anime = ""

    for line in raw.splitlines():
        line = line.strip()
        if not line:
            continue
        if line.startswith("@"):
            tit = limpar_titulo_m3u(line[1:].split("\t")[0])
            atual_anime = tit if tit else None
            if atual_anime:
                ficha = fichas.get(normalizar_texto(atual_anime)) or buscar_ficha(fichas, atual_anime)
                poster_anime = ficha["poster"] if ficha else ""
        elif atual_anime:
            parts = line.split("\t")
            if len(parts) >= 4:
                try:
                    temp = int(parts[0])
                    ep = int(parts[1])
                except ValueError:
                    continue
                v_code = parts[2].strip().lower()
                urls = [u.strip() for u in parts[3].split(",") if u.strip()]
                fontes = ordenar_fontes_contingencia(urls)
                if not fontes:
                    continue

                v_key = "dub" if v_code.startswith("dub") else "leg"
                eps_existentes = {x[0] for x in dados_animes[atual_anime][v_key][temp]}
                if ep not in eps_existentes:
                    dados_animes[atual_anime][v_key][temp].append((ep, poster_anime, fontes))

    linhas_animes, n_dub, n_leg = formatar_agrupamento_temporadas(dados_animes, "anime", fichas)
    titulos_animes = set(dados_animes.keys())
    animes_norm = {normalizar_texto(re.sub(r'\s*\(\d{4}\)\s*$', '', t)) for t in titulos_animes}
    print(f"Animes processados: {len(titulos_animes)} animes ({n_dub} itens dublados, {n_leg} itens legendados).")
    return linhas_animes, titulos_animes, animes_norm

def _parsear_bloco_series(bloco, dados_series, dados_doramas, fichas, animes_norm):
    atual_serie = None
    for l in bloco.splitlines():
        l = l.strip()
        if not l:
            continue
        if l.startswith("@"):
            atual_serie = limpar_titulo_m3u(l[1:].split("\t")[0])
            if not atual_serie:
                atual_serie = None
        elif atual_serie:
            chave_norm = normalizar_texto(re.sub(r'\s*\(\d{4}\)\s*$', '', atual_serie))
            if chave_norm in animes_norm:
                continue

            parts = l.split("\t")
            if len(parts) >= 4:
                try:
                    temp = int(parts[0])
                    ep = int(parts[1])
                except ValueError:
                    continue
                v_code = parts[2].strip().lower()
                urls = [u.strip() for u in parts[3].split(",") if u.strip()]
                fontes = ordenar_fontes_contingencia(urls)
                if not fontes:
                    continue

                v_key = "dub" if v_code.startswith("dub") else "leg"
                ficha = fichas.get(normalizar_texto(atual_serie)) or buscar_ficha(fichas, atual_serie)
                poster = ficha["poster"] if ficha else ""
                generos_low = [g.lower() for g in (ficha.get("generos", []) if ficha else [])]

                eh_dorama = any(k in g for g in generos_low for k in ["dorama", "k-drama", "kdrama", "corean"])
                destino = dados_doramas if eh_dorama else dados_series
                eps_existentes = {x[0] for x in destino[atual_serie][v_key][temp]}
                if ep not in eps_existentes:
                    destino[atual_serie][v_key][temp].append((ep, poster, fontes))

def extrair_series_e_doramas_banco(destaques, fichas, fichas_por_tmdb, animes_norm):
    """Puxa séries diretas do Saimo como Opção 1 e complementa todo o catálogo A..Z via RedeflixAPI (Opção 2/Catálogo)."""
    print("Processando banco completo de Séries (Saimo + RedeflixAPI) e Doramas...")
    dados_series = collections.defaultdict(lambda: collections.defaultdict(lambda: collections.defaultdict(list)))
    dados_doramas = collections.defaultdict(lambda: collections.defaultdict(lambda: collections.defaultdict(list)))

    # 1. SAIMO (Prioridade / Opção 1 - links diretos .mp4/.m3u8)
    conteudo_hash = baixar_texto(f"{BASE_FILMES}series-%23.txt", tentativas=2, timeout=20)
    if conteudo_hash:
        _parsear_bloco_series(conteudo_hash, dados_series, dados_doramas, fichas, animes_norm)
    print(f"Séries diretas do Saimo carregadas: {len(dados_series)}.")

    # 2. REDEFLIXAPI (Catálogo completo A..Z + Opção 2 nas séries do Saimo)
    raw_rf = baixar_texto(URL_REDEFLIX_SERIES, tentativas=3, timeout=30)
    total_rf_novas = 0
    total_rf_backup = 0
    if raw_rf:
        try:
            payload = json.loads(raw_rf)
            items = payload.get("items", []) if isinstance(payload, dict) else payload
            print(f"RedeflixAPI retornou {len(items)} séries no JSON.")
            for serie in items:
                nome_bruto = limpar_titulo_m3u(str(serie.get("nome") or serie.get("name") or serie.get("title") or ""))
                id_tmdb = str(serie.get("id_tmdb") or serie.get("tmdb_id") or serie.get("id") or "").strip()
                temporadas = serie.get("temporadas") or serie.get("seasons") or {}

                if not nome_bruto or not id_tmdb or not isinstance(temporadas, dict):
                    continue

                chave_norm = normalizar_texto(re.sub(r'\s*\(\d{4}\)\s*$', '', nome_bruto))
                if chave_norm in animes_norm:
                    continue

                ficha = fichas_por_tmdb.get(id_tmdb) or fichas.get(normalizar_texto(nome_bruto)) or buscar_ficha(fichas, nome_bruto)
                titulo_final = ficha["titulo"] if (ficha and ficha.get("titulo")) else nome_bruto
                poster = ficha["poster"] if ficha else ""
                generos_low = [g.lower() for g in (ficha.get("generos", []) if ficha else [])]
                eh_dorama = any(k in g for g in generos_low for k in ["dorama", "k-drama", "kdrama", "corean"])
                destino = dados_doramas if eh_dorama else dados_series

                ja_existia_saimo = (titulo_final in destino) or (nome_bruto in destino)
                chave_destino = nome_bruto if (nome_bruto in destino and titulo_final not in destino) else titulo_final

                adicionou_algo = False
                for temp_str, total_eps in temporadas.items():
                    try:
                        temp_num = int(temp_str)
                        qtd_eps = int(total_eps)
                    except (ValueError, TypeError):
                        continue
                    if temp_num <= 0 or qtd_eps <= 0:
                        continue
                    qtd_eps = min(qtd_eps, 500)
                    eps_atuais = {x[0]: x for x in destino[chave_destino]["dub"][temp_num]}

                    for ep_num in range(1, qtd_eps + 1):
                        url_ep = f"{BASE_REDEFLIX_SERIE_PLAYER}/{id_tmdb}/{temp_num}/{ep_num}"
                        if ep_num in eps_atuais:
                            # Mantém Saimo como Opção 1 e adiciona RedeflixAPI como Opção 2
                            fontes_ep = eps_atuais[ep_num][2]
                            if url_ep not in fontes_ep and len(fontes_ep) < 3:
                                fontes_ep.append(url_ep)
                                adicionou_algo = True
                        else:
                            destino[chave_destino]["dub"][temp_num].append((ep_num, poster, [url_ep]))
                            adicionou_algo = True

                if adicionou_algo:
                    if ja_existia_saimo:
                        total_rf_backup += 1
                    else:
                        total_rf_novas += 1
        except Exception as e:
            print(f"Aviso ao processar JSON da RedeflixAPI: {e}")

    print(f"RedeflixAPI integrada: {total_rf_novas} séries novas A..Z + {total_rf_backup} séries do Saimo reforçadas com Opção 2.")

    # 3. Complementa com URL_DORAMAS do Saimo caso esteja ativo
    raw_doramas = baixar_texto(URL_DORAMAS, tentativas=2, timeout=20)
    if raw_doramas:
        atual_dorama = None
        poster_dorama = ""
        for line in raw_doramas.splitlines():
            line = line.strip()
            if not line:
                continue
            if line.startswith("@"):
                tit = limpar_titulo_m3u(line[1:].split("\t")[0])
                atual_dorama = tit if tit else None
                if atual_dorama:
                    ficha = fichas.get(normalizar_texto(atual_dorama)) or buscar_ficha(fichas, atual_dorama)
                    poster_dorama = ficha["poster"] if ficha else ""
            elif atual_dorama:
                parts = line.split("\t")
                if len(parts) >= 4:
                    try:
                        temp = int(parts[0])
                        ep = int(parts[1])
                    except ValueError:
                        continue
                    v_code = parts[2].strip().lower()
                    urls = [u.strip() for u in parts[3].split(",") if u.strip()]
                    fontes = ordenar_fontes_contingencia(urls)
                    if not fontes:
                        continue
                    v_key = "dub" if v_code.startswith("dub") else "leg"
                    eps_existentes = {x[0] for x in dados_doramas[atual_dorama][v_key][temp]}
                    if ep not in eps_existentes:
                        dados_doramas[atual_dorama][v_key][temp].append((ep, poster_dorama, fontes))

    linhas_series, n_dub, n_leg = formatar_agrupamento_temporadas(dados_series, "série", fichas)
    linhas_doramas, d_dub, d_leg = formatar_agrupamento_temporadas(dados_doramas, "dorama", fichas)
    print(f"Séries processadas: {len(dados_series)} ({n_dub} dub, {n_leg} leg) | Doramas: {len(dados_doramas)} ({d_dub} dub, {d_leg} leg).")
    return linhas_series, set(dados_series.keys()), linhas_doramas, set(dados_doramas.keys())

def carregar_filmes_extras():
    caminho_arquivo = os.path.join(REPO_ROOT, "data", "listas_extras.txt")
    urls_para_processar = []

    if os.path.exists(caminho_arquivo):
        with open(caminho_arquivo, "r", encoding="utf-8", errors="ignore") as f:
            for linha in f:
                l = linha.strip()
                if l and not l.startswith("#"):
                    urls_para_processar.append(l)

    env_url = os.environ.get("M3U_EXTRA_URL", "").strip()
    if env_url:
        for u in env_url.split(","):
            u_clean = u.strip()
            if u_clean and u_clean not in urls_para_processar:
                urls_para_processar.append(u_clean)

    if not urls_para_processar:
        return [], set()

    linhas_filmes_extras = []
    titulos_extras = set()

    for item in urls_para_processar:
        xtream_info = extrair_credenciais_xtream(item)
        if xtream_info:
            base = xtream_info["base"]
            user = xtream_info["user"]
            pwd = xtream_info["pwd"]
            try:
                cat_map = {}
                url_cat = f"{base}/player_api.php?username={urllib.parse.quote(user)}&password={urllib.parse.quote(pwd)}&action=get_vod_categories"
                texto_cat = baixar_texto(url_cat)
                if texto_cat:
                    try:
                        for c in json.loads(texto_cat):
                            cat_map[str(c.get("category_id"))] = c.get("category_name", "")
                    except Exception:
                        pass

                url_vod = f"{base}/player_api.php?username={urllib.parse.quote(user)}&password={urllib.parse.quote(pwd)}&action=get_vod_streams"
                texto_vod = baixar_texto(url_vod)
                if texto_vod:
                    vod_list = json.loads(texto_vod)
                    for v in vod_list:
                        name = limpar_titulo_m3u(v.get("name", ""))
                        sid = v.get("stream_id")
                        if not name or not sid:
                            continue
                        ext = v.get("container_extension", "mp4")
                        logo = v.get("stream_icon", "").strip()
                        cat_id = str(v.get("category_id", ""))
                        cat_nome = cat_map.get(cat_id, "Filmes - Geral")
                        if not cat_nome.lower().startswith("filmes"):
                            cat_nome = f"Filmes - {cat_nome}"
                        url_filme = f"{base}/movie/{user}/{pwd}/{sid}.{ext}"
                        logo_attr = f' tvg-logo="{logo}"' if logo else ""
                        extinf = f'#EXTINF:-1 tvg-name="{name}" tvg-type="movie"{logo_attr} group-title="{cat_nome}",{name}'
                        linhas_filmes_extras.append(extinf)
                        linhas_filmes_extras.append(url_filme)
                        titulos_extras.add(name)
            except Exception as e:
                print(f"Erro ao carregar filmes extras de {item}: {e}")

    return linhas_filmes_extras, titulos_extras

def processar_filmes(fichas, destaques):
    filmes_por_grupo, titulos_filmes = extrair_filmes_banco(destaques, fichas)

    if os.path.exists(FILMES_M3U_IN):
        em_alta_list = destaques.get("Em alta", [])
        lancamentos_list = destaques.get("Lançamentos de 2026", [])

        with open(FILMES_M3U_IN, "r", encoding="utf-8", errors="ignore") as f:
            linha_extinf = None
            for line in f:
                l = line.strip()
                if not l:
                    continue
                if l.startswith("#EXTINF"):
                    linha_extinf = l
                elif l.startswith("http") and linha_extinf:
                    url = l
                    if eh_fonte_desativada(url):
                        linha_extinf = None
                        continue

                    virgula_idx = linha_extinf.rfind(",")
                    titulo_exibicao = limpar_titulo_m3u(linha_extinf[virgula_idx + 1:]) if virgula_idx != -1 else "Filme"
                    if not titulo_exibicao:
                        linha_extinf = None
                        continue

                    ano_titulo = extrair_ano(titulo_exibicao)
                    nome_sem_versao = limpar_titulo_m3u(re.sub(r'\s*\((?:Dublado|Legendado|Opção)[^)]*\)', '', titulo_exibicao))
                    chave_com_ano = normalizar_texto(nome_sem_versao)
                    chave_sem_ano = normalizar_texto(re.sub(r'\s*\(\d{4}\)\s*$', '', nome_sem_versao))

                    info = fichas.get(chave_com_ano) or fichas.get(chave_sem_ano) or buscar_ficha(fichas, nome_sem_versao)
                    poster = (info["poster"] if info else "") or capa_tmdb(nome_sem_versao) or capa_padrao(nome_sem_versao)
                    generos = info["generos"] if info else []
                    ano_final = ano_titulo or (info.get("ano") if info else None)

                    pode_ser_lancamento_2026 = (ano_final == 2026) or (ano_final is None and "2026" in titulo_exibicao)
                    if pode_ser_lancamento_2026 and any(item["chave_sem_ano"] == chave_sem_ano for item in lancamentos_list):
                        grupo = "Filmes - Lançamentos 2026"
                    elif any(item["chave_sem_ano"] == chave_sem_ano for item in em_alta_list):
                        grupo = "Filmes - Em Alta"
                    elif generos:
                        grupo = f"Filmes - {generos[0].capitalize()}"
                    else:
                        grupo = "Filmes - Geral"

                    logo_str = f' tvg-logo="{poster}"' if poster else ""
                    novo_extinf = f'#EXTINF:-1 tvg-name="{nome_sem_versao}" tvg-type="movie"{logo_str} group-title="{grupo}",{titulo_exibicao}'
                    filmes_por_grupo[grupo].append((novo_extinf, url))
                    titulos_filmes.add(nome_sem_versao)
                    linha_extinf = None

    ordem_grupos_filmes = [
        "Filmes - Em Alta",
        "Filmes - Lançamentos 2026",
        "Filmes - Ação",
        "Filmes - Comédia",
        "Filmes - Drama",
        "Filmes - Terror",
        "Filmes - Suspense",
        "Filmes - Ficção científica",
        "Filmes - Aventura",
        "Filmes - Animação",
        "Filmes - Romance",
        "Filmes - Documentário",
        "Filmes - Família",
        "Filmes - Fantasia",
        "Filmes - Crime",
        "Filmes - Guerra",
        "Filmes - Faroeste",
        "Filmes - Geral"
    ]

    resultado_filmes = []
    for grp in ordem_grupos_filmes:
        if grp in filmes_por_grupo:
            for ext, link in filmes_por_grupo[grp]:
                resultado_filmes.append(ext)
                resultado_filmes.append(link)

    for grp in sorted(filmes_por_grupo.keys()):
        if grp not in ordem_grupos_filmes:
            for ext, link in filmes_por_grupo[grp]:
                resultado_filmes.append(ext)
                resultado_filmes.append(link)

    return resultado_filmes, titulos_filmes

def testar_fonte(f):
    url = f.get("url", "").strip()
    ref = f.get("referer", "").strip()
    headers = {
        "User-Agent": "VLC/3.0.18 LibVLC/3.0.18",
        "Accept": "*/*",
        "Range": "bytes=0-1024",
        "Connection": "close"
    }
    if ref:
        headers["Referer"] = ref
    t0 = time.perf_counter()
    try:
        req = urllib.request.Request(url, headers=headers)
        with urllib.request.urlopen(req, timeout=3.0) as r:
            chunk = r.read(256)
            elapsed_ms = (time.perf_counter() - t0) * 1000.0
            if r.status < 400 and (chunk or r.status in (200, 206)):
                return (True, elapsed_ms)
    except Exception:
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "VLC/3.0.18 LibVLC/3.0.18"}, method="HEAD")
            t0 = time.perf_counter()
            with urllib.request.urlopen(req, timeout=2.5) as r:
                elapsed_ms = (time.perf_counter() - t0) * 1000.0
                if r.status < 400:
                    return (True, elapsed_ms)
        except Exception:
            pass
    return (False, 99999.0)

def eh_fonte_legendada(nome):
    nl = (nome or "").lower()
    return bool(re.search(r"\[leg\]|\(leg\)|\b(?:leg|legendado|eng|english|sap|original)\b", nl))

def eh_canal_portugal(nome, categoria=""):
    n = (nome or "").strip()
    c = (categoria or "").strip().lower()
    nl = n.lower()
    if re.match(r"^\s*(?:\[\s*pt\s*\]|\(\s*pt\s*\)|pt\s*[-:|/]|pt\s+)", nl):
        return True
    if "portugal" in nl or "portugal" in c or re.search(r"\bcanais\s+pt\b", c):
        return True
    if re.search(r"\b(?:rtp\s*[123]|sporttv\s*\d|benfica\s*tv|porto\s*canal|a\s*bola\s*tv|canal\s*11|sic\s+not[ií]cias|tvi\s+reality)\b", nl):
        return True
    return False

def validar_canais(canais_por_cat, canais_adultos=None):
    if canais_adultos is None:
        canais_adultos = []

    for cat in list(canais_por_cat.keys()):
        canais_por_cat[cat] = [
            ch for ch in canais_por_cat[cat]
            if not eh_canal_portugal(ch.get("nome", ""), cat)
        ]

    canais_adultos = [
        ch for ch in canais_adultos
        if not eh_conteudo_gay_ou_trans(ch.get("nome", ""))
        and not eh_canal_portugal(ch.get("nome", ""), "Adulto")
    ]

    todos_normais = [f for lista in canais_por_cat.values() for ch in lista for f in ch["fontes"]]
    todos_adultos = [f for ch in canais_adultos for f in ch["fontes"]]
    todos = todos_normais + todos_adultos

    if not todos:
        return canais_por_cat, canais_adultos

    print(f"Validando velocidade de {len(todos)} links de canais...")
    fontes_unicas = {}
    for f in todos:
        chave = (f["url"], f.get("referer", ""))
        if chave not in fontes_unicas:
            fontes_unicas[chave] = f
            
    chaves = list(fontes_unicas.keys())
    chaves_para_testar = [k for k in chaves if not ("4t75eg.cloud" in k[0].lower() or "/live/" in k[0].lower())]
    with concurrent.futures.ThreadPoolExecutor(max_workers=30) as ex:
        resultados_lista = list(ex.map(testar_fonte, [fontes_unicas[k] for k in chaves_para_testar]))
    resultado = dict(zip(chaves_para_testar, resultados_lista))
    for k in chaves:
        if k not in resultado:
            resultado[k] = (True, 110.0)
    
    vivos = sum(1 for v in resultado.values() if v[0])
    taxa = vivos / len(chaves) if chaves else 0
    print(f"Links respondendo: {vivos}/{len(chaves)} ({taxa*100:.0f}%).")
    
    def ordenar_lista(lista_canais):
        for ch in lista_canais:
            def sort_key(f):
                chave = (f["url"], f.get("referer", ""))
                res = resultado.get(chave, (False, 99999.0))
                res_tier = tier_qualidade(f)
                ativo_rank = 0 if res[0] else 1
                leg_rank = 1 if f.get("legendado") else 0
                latencia = res[1]
                return (res_tier, ativo_rank, leg_rank, latencia)

            ch["fontes"].sort(key=sort_key)
            for f in ch["fontes"]:
                chave = (f["url"], f.get("referer", ""))
                res = resultado.get(chave, (False, 99999.0))
                f["ativo"] = True if ch.get("origem_saimo") else res[0]
                f["latencia_ms"] = round(res[1], 1)
                if not f.get("qualidade"):
                    q = detectar_qualidade(f.get("nome_original", ""), f.get("url", ""))
                    if q:
                        f["qualidade"] = q

            if vivos > 0 and not ch.get("origem_saimo"):
                ativas = [f for f in ch["fontes"] if f.get("ativo")]
                if ativas:
                    ch["fontes"] = ativas

    for lista in canais_por_cat.values():
        ordenar_lista(lista)
    ordenar_lista(canais_adultos)

    removidos_mortos = 0
    if vivos > 0 and taxa >= 0.25:
        for cat in list(canais_por_cat.keys()):
            antes = len(canais_por_cat[cat])
            canais_por_cat[cat] = [
                ch for ch in canais_por_cat[cat]
                if ch.get("origem_saimo") or ch.get("origem_usuario") or any(f.get("ativo") for f in ch.get("fontes", []))
            ]
            removidos_mortos += antes - len(canais_por_cat[cat])
        antes_ad = len(canais_adultos)
        canais_adultos = [
            ch for ch in canais_adultos
            if any(f.get("ativo") for f in ch.get("fontes", []))
        ]
        removidos_mortos += antes_ad - len(canais_adultos)

    try:
        links_testados = len(resultado)
        links_caidos = max(0, links_testados - vivos)
        saude_path = os.path.join(REPO_ROOT, "data", "saude_links.json")
        os.makedirs(os.path.dirname(saude_path), exist_ok=True)
        with open(saude_path, "w", encoding="utf-8") as fp:
            json.dump({
                "data": datetime.now(FUSO_MS).strftime("%d/%m/%Y %H:%M:%S (MS)"),
                "links_testados": links_testados,
                "links_ativos": vivos,
                "links_caidos": links_caidos,
                "canais_removidos": removidos_mortos,
            }, fp, ensure_ascii=False, indent=2)
    except Exception as e:
        print(f"Aviso ao salvar data/saude_links.json: {e}")

    return canais_por_cat, canais_adultos

def salvar_canais_json(canais_por_cat):
    total = sum(len(v) for v in canais_por_cat.values())
    if total < 350:
        return
    caminho = os.path.join(REPO_ROOT, "data", "canais.json")
    os.makedirs(os.path.dirname(caminho), exist_ok=True)
    lista_saida = []
    todas_categorias = [c for c in ORDEM_CATEGORIAS_CANAIS if c in canais_por_cat]
    outras_categorias = [c for c in sorted(canais_por_cat.keys()) if c not in ORDEM_CATEGORIAS_CANAIS]
    ordem_final = todas_categorias + outras_categorias
    for cat in ordem_final:
        canais = sorted(canais_por_cat[cat], key=lambda x: x.get("ordem", 0))
        for ch in canais:
            cid = normalizar_texto(ch["nome"]).replace(" ", "_")
            fontes_lista = []
            for idx, f in enumerate(ch["fontes"]):
                fontes_lista.append({
                    "url": f["url"],
                    "nome": f.get("qualidade") or (f"Fonte {idx+1}" if len(ch["fontes"]) > 1 else "Principal"),
                    "referer": f.get("referer", ""),
                    "agente": f.get("agente", ""),
                    "chave": f.get("chave", ""),
                    "latencia_ms": f.get("latencia_ms"),
                    "ativo": f.get("ativo", True)
                })
            lista_saida.append({
                "id": cid,
                "nome": ch["nome"],
                "logo": ch["logo"],
                "categoria": cat,
                "fontes": fontes_lista
            })
    with open(caminho, "w", encoding="utf-8") as f:
        json.dump(lista_saida, f, ensure_ascii=False, indent=2)

def salvar_restritos_txt(canais_adultos):
    caminho = OUTPUT_RESTRITOS
    linhas = []
    canais = [ch for ch in sorted(canais_adultos, key=lambda x: x.get("ordem", 0)) if not eh_conteudo_gay_ou_trans(ch.get("nome", ""))]
    for ch in canais:
        linhas.append(f"canal: {ch['nome']}")
        linhas.append("categoria: Adulto")
        if ch.get("logo"):
            linhas.append(f"logo: {ch['logo']}")
        for f in ch.get("fontes", []):
            linhas.append(f"fonte: {f['url']}")
            linhas.append(f"url: {f['url']}")
            if f.get("qualidade"):
                linhas.append(f"qualidade: {f['qualidade']}")
            if f.get("referer"):
                linhas.append(f"referer: {f['referer']}")
            if f.get("agente"):
                linhas.append(f"agente: {f['agente']}")
            if f.get("chave"):
                linhas.append(f"chave: {f['chave']}")
        linhas.append("")
    with open(caminho, "w", encoding="utf-8") as f:
        f.write("\n".join(linhas))

def salvar_restritos_json(canais_adultos):
    caminho = os.path.join(REPO_ROOT, "data", "restritos.json")
    os.makedirs(os.path.dirname(caminho), exist_ok=True)
    lista_saida = []
    canais = [ch for ch in sorted(canais_adultos, key=lambda x: x.get("ordem", 0)) if not eh_conteudo_gay_ou_trans(ch.get("nome", ""))]
    for ch in canais:
        cid = normalizar_texto(ch["nome"]).replace(" ", "_")
        fontes_lista = []
        for idx, f in enumerate(ch["fontes"]):
            fontes_lista.append({
                "url": f["url"],
                "nome": f.get("qualidade") or (f"Fonte {idx+1}" if len(ch["fontes"]) > 1 else "Principal"),
                "referer": f.get("referer", ""),
                "agente": f.get("agente", ""),
                "chave": f.get("chave", ""),
                "latencia_ms": f.get("latencia_ms"),
                "ativo": f.get("ativo", True)
            })
        lista_saida.append({
            "id": cid,
            "nome": ch["nome"],
            "logo": ch["logo"],
            "categoria": "Adulto",
            "fontes": fontes_lista
        })
    with open(caminho, "w", encoding="utf-8") as f:
        json.dump(lista_saida, f, ensure_ascii=False, indent=2)

def formatar_adultos_m3u(canais_adultos):
    resultado = []
    numero_canal = 1
    canais = [ch for ch in sorted(canais_adultos, key=lambda x: x.get("ordem", 0)) if not eh_conteudo_gay_ou_trans(ch.get("nome", ""))]
    for ch in canais:
        num_fontes = len(ch["fontes"])
        chno_attr = f' tvg-chno="{numero_canal}"'
        for idx, f in enumerate(ch["fontes"]):
            sufixo = f" (Opção {idx + 1})" if num_fontes > 1 else ""
            nome_final = ch["nome"] + sufixo
            logo_attr = f' tvg-logo="{ch["logo"]}"' if ch.get("logo") else ""
            group_attr = ' group-title="Adulto"'
            ref = f.get("referer", "").strip()
            ua = f.get("agente", "").strip() or "Mozilla/5.0"
            header_attrs = ""
            if ref:
                header_attrs += f' http-referrer="{ref}"'
            if ua:
                header_attrs += f' http-user-agent="{ua}"'
            resultado.append(f'#EXTINF:-1{chno_attr} tvg-name="{ch["nome"]}" tvg-type="live"{logo_attr}{group_attr}{header_attrs},{nome_final}')
            resultado.append(f["url"])
        numero_canal += 1
    return resultado

def salvar_catalogo_txt(canais_por_cat):
    total = sum(len(v) for v in canais_por_cat.values())
    if total < 350:
        return
    caminho = os.path.join(REPO_ROOT, "catalogo.txt")
    linhas = []
    todas_categorias = [c for c in ORDEM_CATEGORIAS_CANAIS if c in canais_por_cat]
    outras_categorias = [c for c in sorted(canais_por_cat.keys()) if c not in ORDEM_CATEGORIAS_CANAIS]
    ordem_final = todas_categorias + outras_categorias
    for cat in ordem_final:
        canais = sorted(canais_por_cat[cat], key=lambda x: x.get("ordem", 0))
        for ch in canais:
            linhas.append(f"canal: {ch['nome']}")
            linhas.append(f"categoria: {cat}")
            if ch.get("logo"):
                linhas.append(f"logo: {ch['logo']}")
            for f in ch["fontes"]:
                linhas.append(f"fonte: {f['url']}")
                if f.get("qualidade"):
                    linhas.append(f"qualidade: {f['qualidade']}")
                if f.get("referer"):
                    linhas.append(f"referer: {f['referer']}")
                if f.get("agente"):
                    linhas.append(f"agente: {f['agente']}")
                if f.get("chave"):
                    linhas.append(f"chave: {f['chave']}")
            linhas.append("")
    with open(caminho, "w", encoding="utf-8") as f:
        f.write("\n".join(linhas))

# ==============================================================================
# RELATÓRIO DE ATUALIZAÇÕES (DATA + ADICIONADOS + REMOVIDOS EM atualizacoes.txt)
# ==============================================================================
def _carregar_snapshot_anterior():
    if os.path.exists(SNAPSHOT_PATH):
        try:
            with open(SNAPSHOT_PATH, "r", encoding="utf-8") as f:
                dados = json.load(f)
                for k in ("canais", "filmes", "series", "doramas", "animes"):
                    dados[k] = sorted(list({limpar_titulo_m3u(x) for x in dados.get(k, []) if limpar_titulo_m3u(x)}))
                return dados
        except Exception:
            pass

    snap = {"canais": [], "filmes": [], "series": [], "doramas": [], "animes": []}
    if os.path.exists(OUTPUT_AOVIVO):
        with open(OUTPUT_AOVIVO, "r", encoding="utf-8", errors="ignore") as f:
            for l in f:
                if l.startswith("#EXTINF:"):
                    m = re.search(r'tvg-name="([^"]+)"', l)
                    if m and limpar_titulo_m3u(m.group(1)):
                        snap["canais"].append(limpar_titulo_m3u(m.group(1)))
    if os.path.exists(OUTPUT_VOD):
        with open(OUTPUT_VOD, "r", encoding="utf-8", errors="ignore") as f:
            for l in f:
                if l.startswith("#EXTINF:"):
                    m_g = re.search(r'group-title="([^"]+)"', l)
                    m_n = re.search(r'tvg-name="([^"]+)"', l)
                    if not m_n:
                        continue
                    grp = (m_g.group(1) if m_g else "").lower()
                    raw_n = limpar_titulo_m3u(m_n.group(1))
                    clean_n = re.sub(r'\s*\((?:Dublado|Legendado)\)\s*S\d+E\d+.*$', '', raw_n, flags=re.IGNORECASE).strip()
                    if not clean_n:
                        continue
                    if grp.startswith("filmes"):
                        snap["filmes"].append(clean_n)
                    elif grp.startswith("séries") or grp.startswith("series"):
                        snap["series"].append(clean_n)
                    elif grp.startswith("doramas"):
                        snap["doramas"].append(clean_n)
                    elif grp.startswith("animes"):
                        snap["animes"].append(clean_n)

    for k in snap:
        snap[k] = sorted(list(set(snap[k])))
    return snap

def registrar_relatorio_atualizacao(novo_snap, modo="Atualização Completa"):
    agora_str = datetime.now(FUSO_MS).strftime("%d/%m/%Y às %H:%M:%S (Campo Grande - MS)")
    anterior = _carregar_snapshot_anterior()

    for k in ("canais", "filmes", "series", "doramas", "animes"):
        novo_snap[k] = sorted(list({limpar_titulo_m3u(x) for x in novo_snap.get(k, []) if limpar_titulo_m3u(x)}))

    categorias_config = [
        ("canais", "CANAL"),
        ("filmes", "FILME"),
        ("series", "SÉRIE"),
        ("doramas", "DORAMA"),
        ("animes", "ANIME"),
    ]

    adicionados_linhas = []
    removidos_linhas = []

    for chave, tag in categorias_config:
        if modo == "Atualização Canais Ao Vivo" and chave != "canais":
            novo_snap[chave] = anterior.get(chave, [])
            continue

        set_ant = set(anterior.get(chave, []))
        set_nov = set(novo_snap.get(chave, []))

        novos = sorted(set_nov - set_ant)
        removidos = sorted(set_ant - set_nov)

        for item in novos:
            adicionados_linhas.append(f"+ [{tag}] {item}")
        for item in removidos:
            removidos_linhas.append(f"- [{tag}] {item}")

    bloco = [
        "========================================================================",
        f"DATA DA ATUALIZAÇÃO: {agora_str}",
        f"TIPO: {modo}",
        f"TOTAIS ATUAIS: {len(novo_snap['canais'])} Canais | {len(novo_snap['filmes'])} Filmes | {len(novo_snap['series'])} Séries | {len(novo_snap['doramas'])} Doramas | {len(novo_snap['animes'])} Animes",
        f"RESUMO DA RODADA: +{len(adicionados_linhas)} adicionado(s) | -{len(removidos_linhas)} removido(s)",
        "------------------------------------------------------------------------",
        "ADICIONADOS NOVOS:"
    ]
    if adicionados_linhas:
        bloco.extend(adicionados_linhas)
    else:
        bloco.append("  (Nenhum item novo nesta execução)")

    bloco.append("")
    bloco.append("REMOVIDOS:")
    if removidos_linhas:
        bloco.extend(removidos_linhas)
    else:
        bloco.append("  (Nenhum item removido nesta execução)")
    bloco.append("========================================================================\n\n")

    texto_novo_bloco = "\n".join(bloco)

    historico_anterior = ""
    if os.path.exists(OUTPUT_CHANGELOG):
        with open(OUTPUT_CHANGELOG, "r", encoding="utf-8", errors="ignore") as f:
            historico_anterior = f.read()

    conteudo_final = (texto_novo_bloco + historico_anterior)[:200000]
    with open(OUTPUT_CHANGELOG, "w", encoding="utf-8") as f:
        f.write(conteudo_final)

    os.makedirs(os.path.dirname(SNAPSHOT_PATH), exist_ok=True)
    with open(SNAPSHOT_PATH, "w", encoding="utf-8") as f:
        json.dump(novo_snap, f, ensure_ascii=False, indent=2)

    print(f"Relatório gravado em atualizacoes.txt ({agora_str}): +{len(adicionados_linhas)} novos, -{len(removidos_linhas)} removidos.")

def main_aovivo():
    processar_listas_recebidas_painel()
    print("Atualizando canais ao vivo...")
    epg_urls = "https://iptv-epg.org/files/epg-br.xml,https://www.open-epg.com/files/brazil3.xml,https://raw.githubusercontent.com/matthuisman/i.mjh.nz/master/PlutoTV/br.xml"
    
    canais_por_cat, canais_adultos = processar_canais()
    total_canais = sum(len(v) for v in canais_por_cat.values())
    if total_canais < 350:
        print(f"PROTEÇÃO ATIVADA: Apenas {total_canais} canais gerados (mínimo exigido: 350). Mantendo arquivos atuais.")
        return

    canais_por_cat, canais_adultos = validar_canais(canais_por_cat, canais_adultos)
    salvar_canais_json(canais_por_cat)
    salvar_catalogo_txt(canais_por_cat)
    linhas_canais = formatar_canais_m3u(canais_por_cat)

    with open(OUTPUT_AOVIVO, "w", encoding="utf-8") as f:
        f.write("\n".join([
            f'#EXTM3U url-tvg="{epg_urls}" x-tvg-url="{epg_urls}" name="Canais Ao Vivo Play"',
            '# Lista dedicada exclusivamente a canais de TV ao vivo (livre de conteúdo adulto)', ''
        ] + linhas_canais))

    if canais_adultos:
        salvar_restritos_txt(canais_adultos)
        salvar_restritos_json(canais_adultos)
        linhas_adultos = formatar_adultos_m3u(canais_adultos)
        with open(OUTPUT_ADULTOS, "w", encoding="utf-8") as f:
            f.write("\n".join([
                f'#EXTM3U name="Canais Adultos +18 (Restrito)"',
                '# Lista restrita protegida por controle parental', ''
            ] + linhas_adultos))

    corpo_vod = []
    if os.path.exists(OUTPUT_VOD):
        with open(OUTPUT_VOD, "r", encoding="utf-8", errors="ignore") as f:
            corpo_vod = f.read().splitlines()[2:]
    todas = [
        f'#EXTM3U url-tvg="{epg_urls}" x-tvg-url="{epg_urls}" name="Canais & Filmes Play"',
        '# Lista unificada de canais ao vivo, filmes, series, animes e doramas com temporadas e EPG',
        ''
    ] + linhas_canais + corpo_vod
    with open(OUTPUT_M3U, "w", encoding="utf-8") as f:
        f.write("\n".join(todas))

    nomes_canais = sorted(list({ch["nome"] for lista in canais_por_cat.values() for ch in lista}))
    registrar_relatorio_atualizacao({
        "canais": nomes_canais,
        "filmes": [],
        "series": [],
        "doramas": [],
        "animes": []
    }, modo="Atualização Canais Ao Vivo")

def main():
    processar_listas_recebidas_painel()
    print("Iniciando geração completa da lista IPTV (Canais + Filmes + Séries + Doramas + Animes)...")
    epg_urls = "https://iptv-epg.org/files/epg-br.xml,https://www.open-epg.com/files/brazil3.xml,https://raw.githubusercontent.com/matthuisman/i.mjh.nz/master/PlutoTV/br.xml"
    cabecalho = [
        f'#EXTM3U url-tvg="{epg_urls}" x-tvg-url="{epg_urls}" name="Canais & Filmes Play"',
        '# Lista unificada de canais ao vivo, filmes, series, animes e doramas com temporadas e EPG',
        ''
    ]

    fichas, fichas_por_tmdb = carregar_fichas()
    destaques = carregar_destaques()

    # 1. Canais Ao Vivo (Saimo + Extras)
    canais_por_cat, canais_adultos = processar_canais()
    total_canais = sum(len(v) for v in canais_por_cat.values())
    linhas_canais = []
    nomes_canais_snap = []

    if total_canais >= 350:
        canais_por_cat, canais_adultos = validar_canais(canais_por_cat, canais_adultos)
        if canais_adultos:
            salvar_restritos_txt(canais_adultos)
            salvar_restritos_json(canais_adultos)
            linhas_adultos = formatar_adultos_m3u(canais_adultos)
            with open(OUTPUT_ADULTOS, "w", encoding="utf-8") as f:
                f.write("\n".join([f'#EXTM3U name="Canais Adultos +18 (Restrito)"', ''] + linhas_adultos))
        salvar_canais_json(canais_por_cat)
        salvar_catalogo_txt(canais_por_cat)
        linhas_canais = formatar_canais_m3u(canais_por_cat)
        nomes_canais_snap = sorted(list({ch["nome"] for lista in canais_por_cat.values() for ch in lista}))

        linhas_so_ao_vivo = [
            f'#EXTM3U url-tvg="{epg_urls}" x-tvg-url="{epg_urls}" name="Canais Ao Vivo Play"',
            '# Lista dedicada exclusivamente a canais de TV ao vivo',
            ''
        ] + linhas_canais
        with open(OUTPUT_AOVIVO, "w", encoding="utf-8") as f:
            f.write("\n".join(linhas_so_ao_vivo))
    else:
        print(f"Aviso: Apenas {total_canais} canais obtidos; preservando aovivo.m3u existente e seguindo para o VOD.")
        if os.path.exists(OUTPUT_AOVIVO):
            with open(OUTPUT_AOVIVO, "r", encoding="utf-8", errors="ignore") as f:
                linhas_canais = f.read().splitlines()[3:]
        nomes_canais_snap = _carregar_snapshot_anterior().get("canais", [])

    # 2. Filmes On Demand (Saimo + Extras)
    linhas_filmes, titulos_filmes = processar_filmes(fichas, destaques)
    linhas_filmes_extras, titulos_filmes_extras = carregar_filmes_extras()
    if linhas_filmes_extras:
        linhas_filmes.extend(linhas_filmes_extras)
        titulos_filmes.update(titulos_filmes_extras)

    # 3. Todos os Animes da base Saimo
    linhas_animes, titulos_animes, animes_norm = extrair_todos_animes_banco(fichas)

    # 4. Todas as Séries e Doramas (Saimo Opção 1 + RedeflixAPI A..Z e Opção 2)
    linhas_series, titulos_series, linhas_doramas, titulos_doramas = extrair_series_e_doramas_banco(
        destaques, fichas, fichas_por_tmdb, animes_norm
    )

    # 5. Grava canais.m3u
    todas_linhas = cabecalho + linhas_canais
    if linhas_filmes:
        todas_linhas.extend(["\n# ===========================================", "# CATÁLOGO DE FILMES ON DEMAND", "# ===========================================\n"])
        todas_linhas.extend(linhas_filmes)
    if linhas_series:
        todas_linhas.extend(["\n# ===========================================", "# CATÁLOGO DE SÉRIES COM TEMPORADAS E EPISÓDIOS", "# ===========================================\n"])
        todas_linhas.extend(linhas_series)
    if linhas_doramas:
        todas_linhas.extend(["\n# ===========================================", "# CATÁLOGO DE DORAMAS COM TEMPORADAS E EPISÓDIOS", "# ===========================================\n"])
        todas_linhas.extend(linhas_doramas)
    if linhas_animes:
        todas_linhas.extend(["\n# ===========================================", "# CATÁLOGO DE ANIMES COM TEMPORADAS E EPISÓDIOS", "# ===========================================\n"])
        todas_linhas.extend(linhas_animes)

    with open(OUTPUT_M3U, "w", encoding="utf-8") as f:
        f.write("\n".join(todas_linhas))

    # 6. Grava vod.m3u
    vod_linhas = ['#EXTM3U name="Filmes, Séries, Doramas e Animes On Demand"', '']
    if linhas_filmes:
        vod_linhas.extend(linhas_filmes)
    if linhas_series:
        vod_linhas.extend(linhas_series)
    if linhas_doramas:
        vod_linhas.extend(linhas_doramas)
    if linhas_animes:
        vod_linhas.extend(linhas_animes)

    with open(OUTPUT_VOD, "w", encoding="utf-8") as f:
        f.write("\n".join(vod_linhas))
    salvar_cache_capas()
    mb_vod = os.path.getsize(OUTPUT_VOD) / (1024 * 1024)
    print(f"Sucesso! vod.m3u gerado ({mb_vod:.2f} MB).")

    # 7. Gera catálogo VOD fatiado (pasta vod/)
    try:
        import gerar_vod
        gerar_vod.gerar_vod_fatiado(OUTPUT_VOD)
    except Exception as e:
        print(f"Aviso ao gerar catálogo VOD fatiado: {e}")

    # 8. Registra data da atualização e lista exata de adicionados/removidos em atualizacoes.txt
    registrar_relatorio_atualizacao({
        "canais": nomes_canais_snap,
        "filmes": sorted(list(titulos_filmes)),
        "series": sorted(list(titulos_series)),
        "doramas": sorted(list(titulos_doramas)),
        "animes": sorted(list(titulos_animes))
    }, modo="Atualização Completa (Canais + Filmes + Séries + Doramas + Animes)")

if __name__ == "__main__":
    if "--aovivo" in sys.argv:
        main_aovivo()
    else:
        main()
