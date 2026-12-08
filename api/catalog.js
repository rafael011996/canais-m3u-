const fs = require('fs');
const path = require('path');

function findFile(filename) {
  const candidates = [
    path.join(process.cwd(), filename),
    path.join(__dirname, '..', filename),
    path.join('/var/task', filename)
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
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

// Varredura recursiva na pasta vod/ para ler também subpastas (vod/series/, vod/filmes/, etc.)
function walkFilesRecursive(dirPath, acc = []) {
  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        walkFilesRecursive(fullPath, acc);
      } else if (entry.isFile()) {
        const lower = entry.name.toLowerCase();
        if (lower.endsWith('.m3u') || lower.endsWith('.m3u8') || lower.endsWith('.txt')) {
          acc.push({
            filePath: fullPath,
            fileName: lower,
            relPath: fullPath.toLowerCase()
          });
        }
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

function extractBaseSeriesTitle(rawName) {
  let s = String(rawName || '')
    .replace(/\[.*?\]/g, ' ')
    .replace(/\((19\d{2}|20\d{2})\)/g, ' ');

  // Remove padrões de temporada/episódio mesmo quando precedidos de hífen, dois-pontos ou barra
  s = s
    .replace(/[-–—:|/]*\s*\bS\d{1,2}\s*[-–—:.]?\s*E\d{1,3}.*$/i, '')
    .replace(/[-–—:|/]*\s*\bT\d{1,2}\s*[-–—:.]?\s*E\d{1,3}.*$/i, '')
    .replace(/[-–—:|/]*\s*\b\d{1,2}\s*[xX]\s*\d{1,3}.*$/i, '')
    .replace(/[-–—:|/]*\s*\b(?:Temporada|Season|Temp)\s*\d{1,2}.*$/i, '')
    .replace(/[-–—:|/]*\s*\b(?:Epis[oó]dio|Episode|Ep\.?)\s*\d{1,3}.*$/i, '')
    .replace(/[-–—:|/\s]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  return s || String(rawName || '').trim();
}

function detectIsSerie(tipoRaw, generosStr = '', titulo = '') {
  const t = String(tipoRaw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
  if (['s', 'serie', 'series', 'tv', 'sr', '2', 'novela', 'anime', 'dorama'].includes(t)) {
    return true;
  }
  if (/^s[eé]rie|tv\s*show/i.test(t)) return true;
  if (/\b(temporada|epis[oó]dio|s\d{1,2}e\d{1,2})\b/i.test(titulo)) return true;
  return false;
}

// Lê fichas.txt no formato TSV real: tipo \t título \t id \t pôster \t gêneros
function loadFichas() {
  const file = findFile('fichas.txt');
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

    const type = detectIsSerie(tipoRaw, generosStr, titulo) ? 'serie' : 'filme';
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

// Varre pasta vod/ (recursivamente) e playlists raiz para vincular URLs reais aos títulos
function attachVodStreams(fichasMap, fichasList) {
  const vodDir = findDir('vod');
  const m3uFiles = vodDir ? walkFilesRecursive(vodDir) : [];

  const rootFilmes = findFile('filmes.m3u');
  if (rootFilmes) m3uFiles.push({ filePath: rootFilmes, fileName: 'filmes.m3u', relPath: 'filmes.m3u' });

  const rootSeries = findFile('series.m3u');
  if (rootSeries) m3uFiles.push({ filePath: rootSeries, fileName: 'series.m3u', relPath: 'series.m3u' });

  let parsedStreams = 0;
  for (const { filePath, fileName, relPath } of m3uFiles) {
    let content = '';
    try {
      content = fs.readFileSync(filePath, 'utf8');
    } catch (_) {
      continue;
    }

    const fileIsSerieHint = /serie|series|novela|anime|dorama|temporada/i.test(relPath || fileName);
    const lines = content.split(/\r?\n/);
    let currentName = '';
    let currentLogo = '';
    let currentGroup = '';

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;

      if (line.startsWith('#EXTINF')) {
        const logoM = line.match(/tvg-logo="([^"]*)"/i);
        const groupM = line.match(/group-title="([^"]*)"/i);
        currentLogo = logoM ? logoM[1] : '';
        currentGroup = groupM ? groupM[1] : '';
        const commaIdx = line.lastIndexOf(',');
        currentName = commaIdx >= 0 ? line.slice(commaIdx + 1).trim() : '';
      } else if (line.startsWith('http://') || line.startsWith('https://')) {
        if (!currentName) continue;
        parsedStreams++;

        const isLeg = /\[L\]|\bLEG\b|LEGENDADO/i.test(currentName);
        const epMatch = currentName.match(/S(\d{1,2})\s*[-–:.]?\s*E(\d{1,3})|(\d{1,2})\s*[xX]\s*(\d{1,3})|T(\d{1,2})\s*[-–:.]?\s*E(\d{1,3})|(?:Epis[oó]dio|Episode|Ep\.?)\s*(\d{1,3})/i);
        const isSerieStream = Boolean(
          epMatch ||
          fileIsSerieHint ||
          /s[eé]rie|series|novela|anime|dorama|temporada/i.test(currentGroup)
        );

        const baseName = extractBaseSeriesTitle(currentName);
        const key = normKey(baseName);
        const targetType = isSerieStream ? 'serie' : 'filme';
        let item = fichasMap.get(`${targetType}:${key}`) || fichasMap.get(key);

        if (!item) {
          item = {
            id: `${targetType}-${key || parsedStreams}`,
            tmdbId: '',
            title: baseName || currentName,
            cleanTitle: baseName || currentName,
            normTitleKey: key,
            searchNorm: normSearchText(`${baseName || currentName} ${currentGroup}`),
            type: targetType,
            year: '2026',
            category: currentGroup || (isSerieStream ? 'Séries' : 'Filmes'),
            genres: currentGroup ? [currentGroup] : [isSerieStream ? 'Séries' : 'Filmes'],
            poster: currentLogo || '',
            rating: '7.5',
            popularity: 0,
            trendingRank: 9999,
            synopsis: `${baseName || currentName} disponível no catálogo TvCampão.`,
            url_dub: '',
            url_leg: '',
            episodes: []
          };
          if (key) {
            fichasMap.set(`${targetType}:${key}`, item);
            if (!fichasMap.has(key)) fichasMap.set(key, item);
          }
          fichasList.push(item);
        }

        if (item) {
          if (isSerieStream) item.type = 'serie';
          if (!item.poster && currentLogo) item.poster = currentLogo;

          if (epMatch) {
            item.type = 'serie';
            const s = epMatch[1] || epMatch[3] || epMatch[5] || '1';
            const e = epMatch[2] || epMatch[4] || epMatch[6] || epMatch[7] || '1';
            const epLabel = `T${String(s).padStart(2, '0')}E${String(e).padStart(2, '0')}`;
            if (!item.episodes.some(x => x.code === epLabel)) {
              item.episodes.push({
                code: epLabel,
                title: currentName,
                url: line
              });
            }
            if (!item.url_dub) item.url_dub = line;
          } else {
            if (isLeg) {
              if (!item.url_leg) item.url_leg = line;
            } else {
              if (!item.url_dub) item.url_dub = line;
            }
            if (!item.url_dub && item.url_leg) item.url_dub = item.url_leg;
          }
        }
        currentName = '';
      }
    }
  }

  // Ordena episódios dentro de cada série (T01E01, T01E02...)
  for (const item of fichasList) {
    if (item.episodes && item.episodes.length > 1) {
      item.episodes.sort((a, b) => a.code.localeCompare(b.code));
      if (!item.url_dub && item.episodes[0]) {
        item.url_dub = item.episodes[0].url;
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
    .filter(i => (i.url_dub || i.url_leg) && i.tmdbId && i.trendingRank < 9999)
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

  const channels = [];
  if (!m3uPath) return channels;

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

      const key = normKey(currentName);
      let logoUrl = currentLogo;
      if (!logoUrl && logosDir && key) {
        const pngCandidate = path.join(logosDir, `${key}.png`);
        if (fs.existsSync(pngCandidate)) {
          logoUrl = `/logos/${key}.png`;
        }
      }

      let programTitle = currentGroup || 'Programação ao vivo';
      let programEnd = '';
      let progress = 45;

      const epgList = epgData[currentId] || epgData[currentName] || epgData[key];
      if (Array.isArray(epgList)) {
        const activeProg = epgList.find(p => {
          const st = Number(p.start || p.start_timestamp || 0);
          const en = Number(p.stop || p.end || p.stop_timestamp || 0);
          return st <= nowSec && en >= nowSec;
        });
        if (activeProg) {
          programTitle = activeProg.title || activeProg.name || programTitle;
          const st = Number(activeProg.start || activeProg.start_timestamp || 0);
          const en = Number(activeProg.stop || activeProg.end || activeProg.stop_timestamp || 0);
          if (en > st) {
            progress = Math.min(100, Math.max(5, Math.round(((nowSec - st) / (en - st)) * 100)));
            const endDate = new Date(en * 1000);
            const hh = String(endDate.getUTCHours() === 0 ? 20 : (endDate.getUTCHours() - 4 + 24) % 24).padStart(2, '0');
            const mm = String(endDate.getUTCMinutes()).padStart(2, '0');
            programEnd = `até ${hh}:${mm}`;
          }
        }
      }

      channels.push({
        id: `ch-${channels.length + 1}`,
        name: currentName,
        searchNorm: normSearchText(`${currentName} ${currentGroup} ${programTitle}`),
        key,
        group: currentGroup || 'TV Ao Vivo',
        logo: logoUrl,
        url: line,
        program: programTitle,
        programEnd,
        progress
      });

      currentName = '';
    }
  }

  return channels;
}

let cachedCatalog = null;
let cacheTime = 0;

async function getFullCatalog() {
  const now = Date.now();
  if (cachedCatalog && now - cacheTime < 15 * 60 * 1000) {
    return cachedCatalog;
  }

  const { map: fichasMap, byTmdbId, list: fichasList } = loadFichas();
  attachVodStreams(fichasMap, fichasList);
  const tmdbRanked = await enrichWithTmdbTrending(fichasMap, byTmdbId, fichasList);
  const channels = loadLiveChannels();

  const sortFn = (a, b) => {
    const aHasStream = (a.url_dub || a.url_leg || (a.episodes && a.episodes.length > 0)) ? 1 : 0;
    const bHasStream = (b.url_dub || b.url_leg || (b.episodes && b.episodes.length > 0)) ? 1 : 0;
    if (aHasStream !== bHasStream) return bHasStream - aHasStream;

    if (a.trendingRank !== b.trendingRank) return a.trendingRank - b.trendingRank;
    if (b.popularity !== a.popularity) return b.popularity - a.popularity;

    return Number(b.year || 0) - Number(a.year || 0);
  };

  const sortedVod = [...fichasList].sort(sortFn);
  const sortedFilmes = sortedVod.filter(i => i.type === 'filme');
  const sortedSeries = sortedVod.filter(i => i.type === 'serie');
  const withStreamCount = sortedVod.filter(i => i.url_dub || i.url_leg || (i.episodes && i.episodes.length > 0)).length;

  cachedCatalog = {
    tmdbRanked,
    totalVod: fichasList.length,
    totalFilmes: sortedFilmes.length,
    totalSeries: sortedSeries.length,
    totalStreams: withStreamCount,
    totalChannels: channels.length,
    allItems: sortedVod,
    allFilmes: sortedFilmes,
    allSeries: sortedSeries,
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

  if (qNorm) {
    const tokens = qNorm.split(' ').filter(Boolean);
    const matchFn = item => {
      const hay = item.searchNorm || normSearchText(`${item.title} ${item.category}`);
      return tokens.every(tok => hay.includes(tok));
    };

    const matchedFilmes = catalog.allFilmes.filter(matchFn).slice(0, 150);
    const matchedSeries = catalog.allSeries.filter(matchFn).slice(0, 150);

    const matchedChannels = catalog.channels
      .filter(ch => {
        const hay = ch.searchNorm || normSearchText(`${ch.name} ${ch.group} ${ch.program}`);
        return tokens.every(tok => hay.includes(tok));
      })
      .slice(0, 100);

    return res.status(200).json({
      query: rawQuery,
      items: [...matchedFilmes, ...matchedSeries],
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
    items: catalog.allFilmes.slice(0, 1500),
    series: catalog.allSeries.slice(0, 1500),
    channels: catalog.channels
  });
};
