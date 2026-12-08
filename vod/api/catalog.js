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

function normKey(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\[.*?\]|\(.*?\)/g, '')
    .replace(/[^a-z0-9]/g, '');
}

// Lê fichas.txt no formato TSV real do gerar_generos.py:
// tipo \t título \t id \t pôster \t gêneros
function loadFichas() {
  const file = findFile('fichas.txt');
  const map = new Map();
  const list = [];
  if (!file) return { map, list };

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

    const tipoRaw = (parts[0] || '').trim().toLowerCase();
    const titulo = (parts[1] || '').trim();
    const tmdbId = (parts[2] || '').trim();
    const posterPath = (parts[3] || '').trim();
    const generosStr = (parts[4] || '').trim();

    if (!titulo) continue;

    const type = (tipoRaw === 's' || tipoRaw === 'serie') ? 'serie' : 'filme';
    const yearMatch = titulo.match(/\((19\d{2}|20\d{2})\)/);
    const year = yearMatch ? yearMatch[1] : '2026';
    const cleanTitle = titulo.replace(/\((19\d{2}|20\d{2})\)/g, '').trim() || titulo;
    const poster = posterPath
      ? (posterPath.startsWith('http') ? posterPath : `${posterBase}${posterPath}`)
      : '';
    const genres = generosStr
      ? generosStr.split(',').map(g => g.trim()).filter(Boolean)
      : ['Catálogo'];

    const item = {
      id: tmdbId || normKey(titulo),
      title: titulo,
      cleanTitle,
      type,
      year,
      category: genres[0] || 'Geral',
      genres,
      poster,
      rating: (7.2 + ((cleanTitle.length % 18) / 10)).toFixed(1),
      synopsis: `${cleanTitle} (${year}) — ${genres.join(', ')}. Disponível no catálogo TvCampão.`,
      url_dub: '',
      url_leg: '',
      episodes: []
    };

    const key = normKey(titulo);
    if (!map.has(key)) {
      map.set(key, item);
      list.push(item);
    }
  }
  return { map, list };
}

// Varre pasta vod/ ou filmes.m3u para vincular URLs reais aos títulos do fichas.txt
function attachVodStreams(fichasMap, fichasList) {
  const vodDir = findDir('vod');
  const m3uFiles = [];

  if (vodDir) {
    try {
      const files = fs.readdirSync(vodDir);
      for (const f of files) {
        if (f.endsWith('.m3u') || f.endsWith('.m3u8') || f.endsWith('.txt')) {
          m3uFiles.push(path.join(vodDir, f));
        }
      }
    } catch (_) {}
  }

  const rootFilmes = findFile('filmes.m3u');
  if (rootFilmes) m3uFiles.push(rootFilmes);

  let parsedStreams = 0;
  for (const filePath of m3uFiles) {
    if (parsedStreams > 25000) break;
    let content = '';
    try {
      content = fs.readFileSync(filePath, 'utf8');
    } catch (_) {
      continue;
    }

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
        const epMatch = currentName.match(/S(\d{1,2})\s*E(\d{1,2})|(\d{1,2})x(\d{1,2})/i);
        const baseName = currentName
          .replace(/S\d{1,2}\s*E\d{1,2}.*$/i, '')
          .replace(/\d{1,2}x\d{1,2}.*$/i, '')
          .replace(/\[.*?\]/g, '')
          .trim();

        const key = normKey(baseName);
        let item = fichasMap.get(key);

        if (!item && fichasList.length < 3000) {
          item = {
            id: key || `vod-${parsedStreams}`,
            title: baseName || currentName,
            cleanTitle: baseName || currentName,
            type: epMatch || /s[eé]rie/i.test(currentGroup) ? 'serie' : 'filme',
            year: '2026',
            category: currentGroup || 'VOD',
            genres: currentGroup ? [currentGroup] : ['VOD'],
            poster: currentLogo || '',
            rating: '7.8',
            synopsis: `${baseName || currentName} disponível no catálogo TvCampão.`,
            url_dub: '',
            url_leg: '',
            episodes: []
          };
          fichasMap.set(key, item);
          fichasList.push(item);
        }

        if (item) {
          if (!item.poster && currentLogo) item.poster = currentLogo;
          if (epMatch) {
            item.type = 'serie';
            const s = epMatch[1] || epMatch[3] || '1';
            const e = epMatch[2] || epMatch[4] || '1';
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
}

// Lê canais ao vivo de aovivo.m3u / canais.m3u / catalogo.txt + EPG (epg-leve.json / epg.json)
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

      // Filtra conteúdo adulto da listagem principal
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

      // Busca programa atual no EPG se disponível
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

let cachedResponse = null;
let cacheTime = 0;

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');

  const now = Date.now();
  if (cachedResponse && now - cacheTime < 5 * 60 * 1000) {
    return res.status(200).json(cachedResponse);
  }

  const { map: fichasMap, list: fichasList } = loadFichas();
  attachVodStreams(fichasMap, fichasList);
  const channels = loadLiveChannels();

  // Prioriza itens que têm pôster + stream real, mantendo também o catálogo completo
  const withStream = fichasList.filter(i => i.url_dub || i.url_leg);
  const withoutStream = fichasList.filter(i => !i.url_dub && !i.url_leg);
  const orderedVod = [...withStream, ...withoutStream].slice(0, 1200);

  cachedResponse = {
    totalVod: fichasList.length,
    totalStreams: withStream.length,
    totalChannels: channels.length,
    items: orderedVod,
    channels
  };
  cacheTime = now;

  return res.status(200).json(cachedResponse);
};
