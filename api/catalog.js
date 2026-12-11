const fs = require('fs');
const path = require('path');

function findFile(filename) {
  const candidates = [
    path.join(process.cwd(), filename),
    path.join(__dirname, '..', filename),
    path.join('/var/task', filename)
  ];
  for (const p of candidates) {
    if (fs.existsSync(p) && fs.statSync(p).isFile()) return p;
  }
  return null;
}

function findDir(dirname) {
  const candidates = [
    path.join(process.cwd(), dirname),
    path.join(__dirname, '..', dirname),
    path.join('/var/task', dirname)
  ];
  for (const p of candidates) {
    if (fs.existsSync(p) && fs.statSync(p).isDirectory()) return p;
  }
  return null;
}

function walkAllFilesRecursive(dirPath, acc = []) {
  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        walkAllFilesRecursive(fullPath, acc);
      } else if (entry.isFile()) {
        acc.push({
          filePath: fullPath,
          fileName: entry.name.toLowerCase(),
          relPath: fullPath.toLowerCase()
        });
      }
    }
  } catch (_) {}
  return acc;
}

function normKey(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\[.*?\]|\(.*?\)/g, '')
    .replace(/\b(19\d{2}|20\d{2})\b/g, '')
    .replace(/\b(dublado|legendado|dub|leg|fhd|hd|4k|sd|uhd|dual|nacional)\b/gi, '')
    .replace(/[^a-z0-9]/g, '');
}

function normSearchText(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function detectMediaType(tipoRaw, generosStr = '', titulo = '') {
  const t = String(tipoRaw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
  const combined = `${t} ${String(generosStr || '').toLowerCase()} ${String(titulo || '').toLowerCase()}`;
  if (t === 'anime' || t === 'animes' || /\banime(s)?\b/i.test(combined)) {
    return 'anime';
  }
  if (['s', 'serie', 'series', 'tv', 'sr', '2', 'novela', 'dorama'].includes(t)) {
    return 'serie';
  }
  if (/^s[eé]rie|tv\s*show/i.test(t)) return 'serie';
  if (/\b(temporada|epis[oó]dio|s\d{1,2}e\d{1,2})\b/i.test(titulo)) return 'serie';
  return 'filme';
}

function detectIsSerie(tipoRaw, generosStr = '', titulo = '') {
  const kind = detectMediaType(tipoRaw, generosStr, titulo);
  return kind === 'serie' || kind === 'anime';
}

// Lê fichas.txt: tipo \t título \t id \t pôster \t gêneros
function loadFichas() {
  const file = findFile('fichas.txt') || findFile('vod/fichas.txt');
  const map = new Map();
  const byTmdbId = new Map();
  const list = [];
  if (!file) return { map, byTmdbId, list };

  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  let posterBase = 'https://image.tmdb.org/t/p/w342';

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('capa:')) {
      posterBase = line.replace('capa:', '').trim();
      continue;
    }
    if (line.startsWith('#')) continue;

    const parts = raw.split('\t');
    if (parts.length < 2) continue;

    const tipoRaw = (parts[0] || '').trim();
    const titulo = (parts[1] || '').trim();
    const tmdbId = (parts[2] || '').trim();
    const posterPath = (parts[3] || '').trim();
    const generosStr = (parts[4] || '').trim();

    if (!titulo) continue;

    const type = detectMediaType(tipoRaw, generosStr, titulo);
    const yearMatch = titulo.match(/\((19\d{2}|20\d{2})\)/);
    const year = yearMatch ? yearMatch[1] : '2026';
    const cleanTitle = titulo.replace(/\((19\d{2}|20\d{2})\)/g, '').trim() || titulo;
    const poster = posterPath
      ? (posterPath.startsWith('http') ? posterPath : `${posterBase}${posterPath}`)
      : '';
    const genres = generosStr
      ? generosStr.split(',').map(g => g.trim()).filter(Boolean)
      : ['Catálogo'];

    const key = normKey(titulo);
    const item = {
      id: tmdbId ? `${type}-${tmdbId}` : `${type}-${key || list.length}`,
      tmdbId: tmdbId || '',
      title: titulo,
      cleanTitle,
      normTitleKey: key,
      searchNorm: normSearchText(`${titulo} ${genres.join(' ')}`),
      type,
      year,
      category: genres[0] || 'Geral',
      genres,
      poster,
      rating: '7.5',
      popularity: 0,
      trendingRank: 9999,
      synopsis: `${cleanTitle} (${year}) — ${genres.join(', ')}. Disponível no catálogo TvCampão.`,
      url_dub: '',
      url_leg: '',
      alt_urls: [],
      episodes: []
    };

    const typedKey = `${type}:${key}`;
    if (!map.has(typedKey)) {
      map.set(typedKey, item);
      if (!map.has(key)) map.set(key, item);
      list.push(item);
      if (tmdbId) {
        const idKey = `${type}:${tmdbId}`;
        if (!byTmdbId.has(idKey)) byTmdbId.set(idKey, []);
        byTmdbId.get(idKey).push(item);
      }
    }
  }
  return { map, byTmdbId, list };
}

// Lê o mapa de servidores (base: 18 https://nixplay.lat/movie/saimo-vods/221097/)
function loadServerBases(vodFiles) {
  const bases = new Map();
  const candidates = [
    findFile('vod/indice.txt'),
    findFile('vod/indice'),
    findFile('vod/_indice.txt'),
    findFile('indice.txt'),
    findFile('indice'),
    findFile('_indice.txt'),
    ...vodFiles.map(f => f.filePath)
  ].filter(Boolean);

  const visited = new Set();
  for (const fp of candidates) {
    if (visited.has(fp)) continue;
    visited.add(fp);
    let content = '';
    try {
      content = fs.readFileSync(fp, 'utf8');
    } catch (_) {
      continue;
    }
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      const m = line.match(/^base:\s*(\d+)\s+(https?:\/\/\S+)/i);
      if (m) {
        const id = m[1];
        let baseUrl = m[2].trim();
        if (!baseUrl.endsWith('/')) baseUrl += '/';
        bases.set(id, baseUrl);
      }
    }
    if (bases.size > 0 && (fp.endsWith('indice') || fp.endsWith('indice.txt'))) {
      break;
    }
  }
  return bases;
}

// Converte "18:1100,22:355071,28:208429" em lista ordenada de URLs completas
function resolveServerLinks(specStr, serverBases) {
  if (!specStr) return [];
  const pairs = String(specStr).split(',').map(s => s.trim()).filter(Boolean);
  const resolved = [];

  for (const pair of pairs) {
    if (pair.startsWith('http://') || pair.startsWith('https://')) {
      resolved.push({ url: pair, score: pair.startsWith('https://') ? 10 : 5 });
      continue;
    }
    const colonIdx = pair.indexOf(':');
    if (colonIdx <= 0) continue;
    const srvId = pair.slice(0, colonIdx).trim();
    let mediaPath = pair.slice(colonIdx + 1).trim();
    const base = serverBases.get(srvId);
    if (!base || !mediaPath) continue;
    if (base.includes('desativado.invalid')) continue;

    if (!/\.(mp4|m3u8|mkv|avi|ts)(\?.*)?$/i.test(mediaPath)) {
      mediaPath += '.mp4';
    }
    const fullUrl = `${base}${mediaPath.replace(/^\//, '')}`;

    // Prioriza servidores HTTPS / estáveis (nixplay.lat, telaplay93, 4t75eg, dbonline)
    let score = 5;
    if (fullUrl.startsWith('https://')) score += 4;
    if (fullUrl.includes('nixplay.lat')) score += 4;
    if (fullUrl.includes('telaplay93.top')) score += 3;
    if (fullUrl.includes('4t75eg.cloud')) score += 2;
    if (fullUrl.includes('dbonline.tech-cdn.top')) score += 2;
    resolved.push({ url: fullUrl, score });
  }

  resolved.sort((a, b) => b.score - a.score);
  return resolved.map(r => r.url);
}

// Lê os arquivos fatiados da pasta vod/ (filmes-*.txt e series-*-*.txt)
function attachCompactVodCatalog(fichasMap, fichasList) {
  const vodDir = findDir('vod');
  const vodFiles = vodDir ? walkAllFilesRecursive(vodDir) : [];
  const serverBases = loadServerBases(vodFiles);

  if (serverBases.size === 0 || vodFiles.length === 0) return;

  for (const { filePath, fileName } of vodFiles) {
    // Pula arquivos de índice/busca/metadados que não contêm links de stream
    if (
      fileName === 'indice' ||
      fileName === 'indice.txt' ||
      fileName === '_indice.txt' ||
      fileName === 'busca.txt' ||
      fileName === 'destaques.txt' ||
      fileName === 'fichas.txt' ||
      /^series-[#a-z]\.txt$/i.test(fileName)
    ) {
      continue;
    }

    let content = '';
    try {
      content = fs.readFileSync(filePath, 'utf8');
    } catch (_) {
      continue;
    }

    const lines = content.split(/\r?\n/);
    const isMovieSlice = /^filmes-[#a-z]\.txt$/i.test(fileName);
    let currentItem = null;

    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i];
      const line = raw.trim();
      if (!line || line.startsWith('base:')) continue;

      // 1. Formato de filmes-*.txt: Título \t dub=18:123,22:456 \t leg=18:789
      if (isMovieSlice && !line.startsWith('@')) {
        const parts = raw.split('\t');
        const title = (parts[0] || '').trim();
        if (!title) continue;

        let dubSpec = '';
        let legSpec = '';
        for (let c = 1; c < parts.length; c++) {
          const col = (parts[c] || '').trim();
          if (col.startsWith('dub=')) dubSpec = col.slice(4);
          else if (col.startsWith('leg=')) legSpec = col.slice(4);
        }

        const dubUrls = resolveServerLinks(dubSpec, serverBases);
        const legUrls = resolveServerLinks(legSpec, serverBases);
        const allUrls = Array.from(new Set([...dubUrls, ...legUrls]));
        if (!allUrls.length) continue;

        const key = normKey(title);
        const yearMatch = title.match(/\((19\d{2}|20\d{2})\)/);
        const year = yearMatch ? yearMatch[1] : '2026';
        const cleanTitle = title.replace(/\((19\d{2}|20\d{2})\)/g, '').trim() || title;

        let item = fichasMap.get(`filme:${key}`) || fichasMap.get(key);
        if (!item) {
          item = {
            id: `filme-${key || fichasList.length}`,
            tmdbId: '',
            title,
            cleanTitle,
            normTitleKey: key,
            searchNorm: normSearchText(`${title} ${year}`),
            type: 'filme',
            year,
            category: 'Filmes',
            genres: ['Filmes'],
            poster: '',
            rating: '7.5',
            popularity: 0,
            trendingRank: 9999,
            synopsis: `${cleanTitle} (${year}) disponível no catálogo TvCampão.`,
            url_dub: '',
            url_leg: '',
            alt_urls: [],
            episodes: []
          };
          if (key) {
            fichasMap.set(`filme:${key}`, item);
            if (!fichasMap.has(key)) fichasMap.set(key, item);
          }
          fichasList.push(item);
        }

        if (dubUrls.length > 0 && !item.url_dub) item.url_dub = dubUrls[0];
        if (legUrls.length > 0 && !item.url_leg) item.url_leg = legUrls[0];
        if (!item.url_dub && item.url_leg) item.url_dub = item.url_leg;
        item.alt_urls = Array.from(new Set([...(item.alt_urls || []), ...allUrls])).slice(0, 8);
        continue;
      }

      // 2. Cabeçalho de série em series-*-*.txt: @Nome do Título \t Ano
      if (line.startsWith('@')) {
        const parts = raw.slice(1).split('\t');
        const title = (parts[0] || '').trim();
        const year = (parts[1] || '').trim() || '2026';
        const inlineAudio = (parts[2] || '').trim().toLowerCase();
        const inlineLinks = (parts[3] || '').trim();

        if (!title) {
          currentItem = null;
          continue;
        }

        const key = normKey(title);
        const isInlineMovie = Boolean(inlineLinks);
        const targetType = isInlineMovie ? 'filme' : 'serie';

        let item = fichasMap.get(`${targetType}:${key}`) || fichasMap.get(key);
        if (!item) {
          item = {
            id: `${targetType}-${key || fichasList.length}`,
            tmdbId: '',
            title: year && !title.includes(year) ? `${title} (${year})` : title,
            cleanTitle: title,
            normTitleKey: key,
            searchNorm: normSearchText(`${title} ${year}`),
            type: targetType,
            year,
            category: isInlineMovie ? 'Filmes' : 'Séries',
            genres: [isInlineMovie ? 'Filmes' : 'Séries'],
            poster: '',
            rating: '7.5',
            popularity: 0,
            trendingRank: 9999,
            synopsis: `${title} (${year}) disponível no catálogo TvCampão.`,
            url_dub: '',
            url_leg: '',
            alt_urls: [],
            episodes: []
          };
          if (key) {
            fichasMap.set(`${targetType}:${key}`, item);
            if (!fichasMap.has(key)) fichasMap.set(key, item);
          }
          fichasList.push(item);
        }

        if (year && item.year === '2026') item.year = year;
        currentItem = item;

        if (inlineLinks) {
          item.type = 'filme';
          const urls = resolveServerLinks(inlineLinks, serverBases);
          if (urls.length > 0) {
            if (inlineAudio === 'leg') {
              if (!item.url_leg) item.url_leg = urls[0];
            } else {
              if (!item.url_dub) item.url_dub = urls[0];
            }
            if (!item.url_dub && item.url_leg) item.url_dub = item.url_leg;
            item.alt_urls = Array.from(new Set([...(item.alt_urls || []), ...urls])).slice(0, 6);
          }
        }
        continue;
      }

      if (!currentItem) continue;

      const parts = raw.split('\t');
      // 3. Linha de episódio: Temporada \t Episódio \t dub/leg \t 19:1100/1/1,23:355071...
      if (parts.length >= 4 && /^\d+$/.test(parts[0].trim()) && /^\d+$/.test(parts[1].trim())) {
        const season = parts[0].trim();
        const episode = parts[1].trim();
        const audio = (parts[2] || 'dub').trim().toLowerCase();
        const linksSpec = (parts[3] || '').trim();
        const urls = resolveServerLinks(linksSpec, serverBases);

        if (urls.length > 0) {
          if (currentItem.type !== 'anime') currentItem.type = 'serie';
          const epCode = `T${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`;
          const existingEp = currentItem.episodes.find(e => e.code === epCode);

          if (!existingEp) {
            currentItem.episodes.push({
              code: epCode,
              title: `${currentItem.cleanTitle} - ${epCode} (${audio === 'leg' ? 'Legendado' : 'Dublado'})`,
              url: urls[0],
              url_dub: audio === 'leg' ? '' : urls[0],
              url_leg: audio === 'leg' ? urls[0] : '',
              alt_urls: urls.slice(0, 5)
            });
          } else {
            if (audio === 'leg' && !existingEp.url_leg) existingEp.url_leg = urls[0];
            if (audio !== 'leg' && !existingEp.url_dub) {
              existingEp.url_dub = urls[0];
              existingEp.url = urls[0];
            }
            existingEp.alt_urls = Array.from(new Set([...(existingEp.alt_urls || []), ...urls])).slice(0, 5);
          }

          if (!currentItem.url_dub) currentItem.url_dub = urls[0];
        }
      } else if (parts.length >= 2 && /^(dub|leg)$/i.test(parts[0].trim())) {
        const audio = parts[0].trim().toLowerCase();
        const linksSpec = (parts[1] || '').trim();
        const urls = resolveServerLinks(linksSpec, serverBases);
        if (urls.length > 0) {
          currentItem.type = 'filme';
          if (audio === 'leg') {
            if (!currentItem.url_leg) currentItem.url_leg = urls[0];
          } else {
            if (!currentItem.url_dub) currentItem.url_dub = urls[0];
          }
          if (!currentItem.url_dub && currentItem.url_leg) currentItem.url_dub = currentItem.url_leg;
          currentItem.alt_urls = Array.from(new Set([...(currentItem.alt_urls || []), ...urls])).slice(0, 6);
        }
      }
    }
  }

  for (const item of fichasList) {
    if (item.episodes && item.episodes.length > 1) {
      item.episodes.sort((a, b) => a.code.localeCompare(b.code));
      if (item.episodes[0]) {
        item.url_dub = item.episodes[0].url_dub || item.episodes[0].url;
        if (item.episodes[0].url_leg) item.url_leg = item.episodes[0].url_leg;
      }
    }
  }
}

async function enrichWithTmdbTrending(fichasMap, byTmdbId, fichasList) {
  const apiKey = process.env.TMDB_API_KEY || '4ef0d7355d9ffb5151e987764708ce96';

  const endpoints = [
    { type: 'filme', url: `https://api.themoviedb.org/3/trending/movie/week?api_key=${apiKey}&language=pt-BR` },
    { type: 'filme', url: `https://api.themoviedb.org/3/movie/popular?api_key=${apiKey}&language=pt-BR&page=1` },
    { type: 'filme', url: `https://api.themoviedb.org/3/movie/popular?api_key=${apiKey}&language=pt-BR&page=2` },
    { type: 'serie', url: `https://api.themoviedb.org/3/trending/tv/week?api_key=${apiKey}&language=pt-BR` },
    { type: 'serie', url: `https://api.themoviedb.org/3/tv/popular?api_key=${apiKey}&language=pt-BR&page=1` },
    { type: 'serie', url: `https://api.themoviedb.org/3/tv/popular?api_key=${apiKey}&language=pt-BR&page=2` }
  ];

  let tmdbOnline = false;

  await Promise.all(
    endpoints.map(async (ep, epIdx) => {
      try {
        const resp = await fetch(ep.url, { signal: AbortSignal.timeout(4000) });
        if (!resp.ok) return;
        const data = await resp.json();
        const results = data.results || [];
        if (results.length > 0) tmdbOnline = true;

        results.forEach((r, idx) => {
          const tId = String(r.id || '');
          const vote = r.vote_average ? Number(r.vote_average).toFixed(1) : null;
          const pop = Number(r.popularity || 0);
          const computedRank = epIdx * 30 + idx + 1;

          const matchedById = byTmdbId.get(`${ep.type}:${tId}`) || [];
          const candidates = [...matchedById];

          const titlesToCheck = [r.title, r.name, r.original_title, r.original_name].filter(Boolean);
          for (const t of titlesToCheck) {
            const k = normKey(t);
            if (!k) continue;
            const foundTyped = fichasMap.get(`${ep.type}:${k}`) || fichasMap.get(k);
            if (foundTyped && !candidates.includes(foundTyped)) {
              if (ep.type === 'serie') foundTyped.type = 'serie';
              candidates.push(foundTyped);
            }
          }

          for (const item of candidates) {
            if (vote && Number(vote) > 0) item.rating = vote;
            if (pop > item.popularity) item.popularity = pop;
            if (computedRank < item.trendingRank) item.trendingRank = computedRank;
            if (r.overview && r.overview.length > 20) item.synopsis = r.overview;
            if (!item.poster && r.poster_path) {
              item.poster = `https://image.tmdb.org/t/p/w342${r.poster_path}`;
            }
          }
        });
      } catch (_) {}
    })
  );

  const topCandidates = fichasList
    .filter(i => (i.url_dub || i.url_leg || (i.episodes && i.episodes.length > 0)) && i.tmdbId && i.trendingRank < 9999)
    .sort((a, b) => a.trendingRank - b.trendingRank)
    .slice(0, 20);

  if (tmdbOnline && topCandidates.length > 0) {
    await Promise.all(
      topCandidates.map(async item => {
        try {
          const mediaPath = item.type === 'serie' ? 'tv' : 'movie';
          const u = `https://api.themoviedb.org/3/${mediaPath}/${item.tmdbId}?api_key=${apiKey}&language=pt-BR`;
          const resp = await fetch(u, { signal: AbortSignal.timeout(3000) });
          if (!resp.ok) return;
          const d = await resp.json();
          if (d.vote_average && Number(d.vote_average) > 0) {
            item.rating = Number(d.vote_average).toFixed(1);
          }
          if (d.popularity) item.popularity = Number(d.popularity);
          if (d.overview && d.overview.length > 20) item.synopsis = d.overview;
        } catch (_) {}
      })
    );
  }

  return tmdbOnline;
}

function parseChannelQualityAndBase(rawName) {
  let base = String(rawName || '').trim();
  let quality = 'HD';
  if (/\b4K\b|\bUHD\b/i.test(base)) quality = '4K';
  else if (/\bFHD\b|1080P/i.test(base)) quality = 'FHD';
  else if (/\bHD\b|720P/i.test(base)) quality = 'HD';
  else if (/\bSD\b|480P/i.test(base)) quality = 'SD';

  const isAlt = /\b(ALT|ALTERNATIVO|BACKUP|BKP|OP[CÇ][AÃ]O\s*2|2)\b/i.test(base);
  if (isAlt && (quality === 'FHD' || quality === 'HD')) {
    quality = `${quality} ALT`;
  }

  base = base
    .replace(/\[(.*?)\]|\((.*?)\)/g, ' ')
    .replace(/\b(4K|UHD|FHD|HD|SD|1080P|720P|480P|H265|HEVC|ALT|ALTERNATIVO|BACKUP|BKP)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return { baseName: base || rawName, quality };
}

function formatMsTime(unixSec) {
  if (!unixSec) return '';
  const d = new Date((Number(unixSec) - 4 * 3600) * 1000);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function parseGuiaTxtFallback() {
  const guiaPath = findFile('guia.txt');
  const map = {};
  if (!guiaPath) return map;
  try {
    const lines = fs.readFileSync(guiaPath, 'utf8').split(/\r?\n/);
    let curKey = '';
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      if (line.startsWith('@') || line.startsWith('#')) {
        curKey = normKey(line.slice(1));
        if (curKey && !map[curKey]) map[curKey] = [];
        continue;
      }
      const parts = raw.split('\t');
      if (curKey && parts.length >= 3) {
        map[curKey].push({
          start: Number(parts[0]) || 0,
          stop: Number(parts[1]) || 0,
          title: (parts[2] || '').trim()
        });
      }
    }
  } catch (_) {}
  return map;
}

function loadLiveChannels() {
  const m3uPath = findFile('aovivo.m3u') || findFile('canais.m3u') || findFile('catalogo.txt');
  const epgPath = findFile('epg-leve.json') || findFile('epg.json');
  const logosDir = findDir('logos');

  let epgData = {};
  if (epgPath) {
    try {
      epgData = JSON.parse(fs.readFileSync(epgPath, 'utf8'));
    } catch (_) {}
  }
  if (!epgData || Object.keys(epgData).length === 0) {
    epgData = parseGuiaTxtFallback();
  }

  const rawChannels = [];
  if (!m3uPath) return rawChannels;

  const lines = fs.readFileSync(m3uPath, 'utf8').split(/\r?\n/);
  let currentName = '';
  let currentLogo = '';
  let currentGroup = '';
  let currentId = '';

  const nowSec = Math.floor(Date.now() / 1000);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    if (line.startsWith('#EXTINF')) {
      const logoM = line.match(/tvg-logo="([^"]*)"/i);
      const groupM = line.match(/group-title="([^"]*)"/i);
      const idM = line.match(/tvg-id="([^"]*)"/i);
      currentLogo = logoM ? logoM[1] : '';
      currentGroup = groupM ? groupM[1] : 'TV Ao Vivo';
      currentId = idM ? idM[1] : '';
      const commaIdx = line.lastIndexOf(',');
      currentName = commaIdx >= 0 ? line.slice(commaIdx + 1).trim() : '';
    } else if (line.startsWith('http://') || line.startsWith('https://')) {
      if (!currentName) continue;

      if (/adulto|xxx|\+18|porn|sexo/i.test(currentGroup) || /adulto|xxx|\+18/i.test(currentName)) {
        currentName = '';
        continue;
      }

      const { baseName, quality } = parseChannelQualityAndBase(currentName);
      const key = normKey(baseName) || normKey(currentName);

      let logoUrl = currentLogo;
      if (!logoUrl && logosDir && key) {
        const pngCandidate = path.join(logosDir, `${key}.png`);
        if (fs.existsSync(pngCandidate)) {
          logoUrl = `/logos/${key}.png`;
        }
      }

      let programTitle = currentGroup || 'Programação ao vivo';
      let programStartStr = '';
      let programEndStr = '';
      let nextProgramTitle = '';
      let nextProgramStartStr = '';
      let progress = 42;
      let schedule = [];

      const epgList = epgData[currentId] || epgData[currentName] || epgData[baseName] || epgData[key];
      if (Array.isArray(epgList) && epgList.length > 0) {
        const normalizedProgs = epgList
          .map(p => ({
            start: Number(p.start || p.start_timestamp || 0),
            stop: Number(p.stop || p.end || p.stop_timestamp || 0),
            title: String(p.title || p.name || '').trim()
          }))
          .filter(p => p.title && p.start > 0)
          .sort((a, b) => a.start - b.start);

        const activeIdx = normalizedProgs.findIndex(p => p.start <= nowSec && p.stop >= nowSec);
        if (activeIdx >= 0) {
          const activeProg = normalizedProgs[activeIdx];
          programTitle = activeProg.title;
          programStartStr = formatMsTime(activeProg.start);
          programEndStr = formatMsTime(activeProg.stop);
          if (activeProg.stop > activeProg.start) {
            progress = Math.min(100, Math.max(5, Math.round(((nowSec - activeProg.start) / (activeProg.stop - activeProg.start)) * 100)));
          }
          if (normalizedProgs[activeIdx + 1]) {
            nextProgramTitle = normalizedProgs[activeIdx + 1].title;
            nextProgramStartStr = formatMsTime(normalizedProgs[activeIdx + 1].start);
          }
          schedule = normalizedProgs
            .slice(Math.max(0, activeIdx - 1), activeIdx + 8)
            .map(p => ({
              startStr: formatMsTime(p.start),
              stopStr: formatMsTime(p.stop),
              title: p.title,
              isNow: p.start <= nowSec && p.stop >= nowSec
            }));
        } else {
          const futureIdx = normalizedProgs.findIndex(p => p.start > nowSec);
          const sliceStart = futureIdx >= 0 ? futureIdx : Math.max(0, normalizedProgs.length - 6);
          if (normalizedProgs[sliceStart]) {
            nextProgramTitle = normalizedProgs[sliceStart].title;
            nextProgramStartStr = formatMsTime(normalizedProgs[sliceStart].start);
          }
          schedule = normalizedProgs.slice(sliceStart, sliceStart + 8).map(p => ({
            startStr: formatMsTime(p.start),
            stopStr: formatMsTime(p.stop),
            title: p.title,
            isNow: false
          }));
        }
      }

      rawChannels.push({
        id: `ch-${rawChannels.length + 1}`,
        name: currentName,
        baseName,
        quality,
        searchNorm: normSearchText(`${currentName} ${baseName} ${currentGroup} ${programTitle} ${nextProgramTitle}`),
        key,
        group: currentGroup || 'TV Ao Vivo',
        logo: logoUrl,
        url: line,
        program: programTitle,
        programStart: programStartStr,
        programEnd: programEndStr,
        nextProgram: nextProgramTitle,
        nextProgramStart: nextProgramStartStr,
        progress,
        schedule
      });

      currentName = '';
    }
  }

  // Agrupa variantes (4K, FHD, FHD ALT, HD, HD ALT, SD) por canal base
  const groupedMap = new Map();
  for (const ch of rawChannels) {
    const gKey = ch.key || normKey(ch.name);
    if (!groupedMap.has(gKey)) {
      groupedMap.set(gKey, {
        ...ch,
        qualities: [{ label: ch.quality, name: ch.name, url: ch.url }]
      });
    } else {
      const existing = groupedMap.get(gKey);
      let label = ch.quality;
      if (existing.qualities.some(q => q.label === label)) {
        if (!existing.qualities.some(q => q.label === `${label} ALT`)) {
          label = `${label} ALT`;
        } else {
          label = `${label} ${existing.qualities.length + 1}`;
        }
      }
      existing.qualities.push({ label, name: ch.name, url: ch.url });
      if (!existing.logo && ch.logo) existing.logo = ch.logo;
      if ((!existing.schedule || existing.schedule.length === 0) && ch.schedule && ch.schedule.length > 0) {
        existing.program = ch.program;
        existing.programStart = ch.programStart;
        existing.programEnd = ch.programEnd;
        existing.nextProgram = ch.nextProgram;
        existing.nextProgramStart = ch.nextProgramStart;
        existing.progress = ch.progress;
        existing.schedule = ch.schedule;
      }
    }
  }

  const qualityRank = { '4K': 1, 'FHD': 2, 'FHD ALT': 3, 'HD': 4, 'HD ALT': 5, 'SD': 6 };
  const finalChannels = Array.from(groupedMap.values()).map(ch => {
    ch.qualities.sort((a, b) => (qualityRank[a.label] || 9) - (qualityRank[b.label] || 9));
    // Define FHD como padrão se existir
    const defaultQ = ch.qualities.find(q => q.label === 'FHD') || ch.qualities[0];
    if (defaultQ) {
      ch.url = defaultQ.url;
      ch.activeQuality = defaultQ.label;
    }
    return ch;
  });

  return finalChannels;
}

let cachedCatalog = null;
let cacheTime = 0;

function attachM3uVodFallback(fichasMap, fichasList) {
  const m3uCandidates = [
    { file: findFile('filmes.m3u'), forceType: 'filme' },
    { file: findFile('series.m3u'), forceType: 'serie' }
  ];

  for (const { file, forceType } of m3uCandidates) {
    if (!file) continue;
    let content = '';
    try {
      content = fs.readFileSync(file, 'utf8');
    } catch (_) {
      continue;
    }
    const lines = content.split(/\r?\n/);
    let curTitle = '';
    let curLogo = '';
    let curGroup = '';

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      if (line.startsWith('#EXTINF')) {
        const logoM = line.match(/tvg-logo="([^"]*)"/i);
        const groupM = line.match(/group-title="([^"]*)"/i);
        curLogo = logoM ? logoM[1] : '';
        curGroup = groupM ? groupM[1] : (forceType === 'serie' ? 'Séries' : 'Filmes');
        const idx = line.lastIndexOf(',');
        curTitle = idx >= 0 ? line.slice(idx + 1).trim() : '';
      } else if (line.startsWith('http://') || line.startsWith('https://')) {
        if (!curTitle) continue;
        const isLeg = /\b(legendado|leg)\b/i.test(curTitle);
        const epMatch = curTitle.match(/\bS(\d{1,2})E(\d{1,2})\b/i) || curTitle.match(/\bT(\d{1,2})E(\d{1,2})\b/i);
        const baseName = curTitle
          .replace(/\b[ST]\d{1,2}E\d{1,2}\b.*$/i, '')
          .replace(/\[.*?\]/g, '')
          .trim();
        const key = normKey(baseName);
        const type = epMatch ? 'serie' : forceType;

        let item = fichasMap.get(`${type}:${key}`) || fichasMap.get(key);
        if (!item) {
          const yearM = baseName.match(/\((19\d{2}|20\d{2})\)/);
          item = {
            id: `${type}-${key || fichasList.length}`,
            tmdbId: '',
            title: baseName,
            cleanTitle: baseName.replace(/\((19\d{2}|20\d{2})\)/g, '').trim() || baseName,
            normTitleKey: key,
            searchNorm: normSearchText(`${baseName} ${curGroup}`),
            type,
            year: yearM ? yearM[1] : '2026',
            category: curGroup || 'Catálogo',
            genres: [curGroup || 'Catálogo'],
            poster: curLogo || '',
            rating: '7.5',
            popularity: 0,
            trendingRank: 9999,
            synopsis: `${baseName} disponível no catálogo TvCampão.`,
            url_dub: '',
            url_leg: '',
            alt_urls: [],
            episodes: []
          };
          if (key) {
            fichasMap.set(`${type}:${key}`, item);
            if (!fichasMap.has(key)) fichasMap.set(key, item);
          }
          fichasList.push(item);
        }

        if (!item.poster && curLogo) item.poster = curLogo;

        if (epMatch) {
          item.type = 'serie';
          const epCode = `T${String(epMatch[1]).padStart(2, '0')}E${String(epMatch[2]).padStart(2, '0')}`;
          let epObj = item.episodes.find(e => e.code === epCode);
          if (!epObj) {
            epObj = {
              code: epCode,
              title: `${item.cleanTitle} - ${epCode}`,
              url: line,
              url_dub: isLeg ? '' : line,
              url_leg: isLeg ? line : '',
              alt_urls: [line]
            };
            item.episodes.push(epObj);
          } else {
            if (isLeg && !epObj.url_leg) epObj.url_leg = line;
            if (!isLeg && !epObj.url_dub) {
              epObj.url_dub = line;
              epObj.url = line;
            }
            if (!epObj.alt_urls.includes(line)) epObj.alt_urls.push(line);
          }
          if (!item.url_dub) item.url_dub = line;
        } else {
          if (isLeg) {
            if (!item.url_leg) item.url_leg = line;
          } else {
            if (!item.url_dub) item.url_dub = line;
          }
          if (!item.url_dub && item.url_leg) item.url_dub = item.url_leg;
          if (!item.alt_urls.includes(line)) item.alt_urls.push(line);
        }

        curTitle = '';
      }
    }
  }
}

function hasPlayableStream(item) {
  return Boolean(
    (item.url_dub && item.url_dub.startsWith('http')) ||
    (item.url_leg && item.url_leg.startsWith('http')) ||
    (Array.isArray(item.episodes) && item.episodes.length > 0)
  );
}

async function getFullCatalog() {
  const now = Date.now();
  if (cachedCatalog && now - cacheTime < 15 * 60 * 1000) {
    return cachedCatalog;
  }

  const { map: fichasMap, byTmdbId, list: fichasList } = loadFichas();
  attachCompactVodCatalog(fichasMap, fichasList);
  attachM3uVodFallback(fichasMap, fichasList);
  const tmdbRanked = await enrichWithTmdbTrending(fichasMap, byTmdbId, fichasList);
  const channels = loadLiveChannels();

  const playableList = fichasList.filter(hasPlayableStream);
  const effectiveList = playableList.length > 0 ? playableList : fichasList;

  const sortFn = (a, b) => {
    if (a.trendingRank !== b.trendingRank) return a.trendingRank - b.trendingRank;
    if (b.popularity !== a.popularity) return b.popularity - a.popularity;
    return Number(b.year || 0) - Number(a.year || 0);
  };

  for (const it of effectiveList) {
    const metaTxt = `${it.title} ${it.category} ${(it.genres || []).join(' ')}`;
    if (it.type !== 'anime' && /\banime(s)?\b/i.test(metaTxt)) {
      it.type = 'anime';
    }
  }

  const sortedVod = [...effectiveList].sort(sortFn);
  const sortedFilmes = sortedVod.filter(i => i.type === 'filme');
  const sortedSeries = sortedVod.filter(i => i.type === 'serie');
  const sortedAnimes = sortedVod.filter(i => i.type === 'anime');
  const withStreamCount = sortedVod.filter(i => i.url_dub || i.url_leg || (i.episodes && i.episodes.length > 0)).length;

  cachedCatalog = {
    tmdbRanked,
    totalVod: fichasList.length,
    totalFilmes: sortedFilmes.length,
    totalSeries: sortedSeries.length,
    totalAnimes: sortedAnimes.length,
    totalStreams: withStreamCount,
    totalChannels: channels.length,
    allItems: sortedVod,
    allFilmes: sortedFilmes,
    allSeries: sortedSeries,
    allAnimes: sortedAnimes,
    channels
  };
  cacheTime = now;
  return cachedCatalog;
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');

  const catalog = await getFullCatalog();
  const rawQuery = (req.query && req.query.q) ? String(req.query.q) : '';
  const qNorm = normSearchText(rawQuery);
  const qCompact = normKey(rawQuery);

  if (qNorm) {
    const tokens = qNorm.split(' ').filter(Boolean);
    const matchFn = item => {
      const hay = item.searchNorm || normSearchText(`${item.title} ${item.category}`);
      if (tokens.every(tok => hay.includes(tok))) return true;
      if (qCompact && item.normTitleKey && item.normTitleKey.includes(qCompact)) return true;
      return false;
    };

    const matchedFilmes = catalog.allFilmes.filter(matchFn).slice(0, 150);
    const matchedSeries = catalog.allSeries.filter(matchFn).slice(0, 150);
    const matchedAnimes = (catalog.allAnimes || []).filter(matchFn).slice(0, 150);

    const matchedChannels = catalog.channels
      .filter(ch => {
        const hay = ch.searchNorm || normSearchText(`${ch.name} ${ch.group} ${ch.program}`);
        return tokens.every(tok => hay.includes(tok));
      })
      .slice(0, 100);

    return res.status(200).json({
      query: rawQuery,
      totalStreams: catalog.totalStreams,
      items: [...matchedFilmes, ...matchedSeries, ...matchedAnimes],
      channels: matchedChannels
    });
  }

  res.setHeader('Cache-Control', 's-maxage=600, stale-while-revalidate=1200');
  return res.status(200).json({
    tmdbRanked: catalog.tmdbRanked,
    totalVod: catalog.totalVod,
    totalFilmes: catalog.totalFilmes,
    totalSeries: catalog.totalSeries,
    totalStreams: catalog.totalStreams,
    totalChannels: catalog.totalChannels,
    items: catalog.allFilmes.slice(0, 3500),
    series: catalog.allSeries.slice(0, 3500),
    animes: (catalog.allAnimes || []).slice(0, 3500),
    channels: catalog.channels
  });
};