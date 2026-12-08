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

function normKey(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

// Lê canais reais do aovivo.m3u / canais.m3u / guia.txt para abrir ao clicar no jogo
function loadChannelMap() {
  const map = new Map();
  const m3uFile = findFile('aovivo.m3u') || findFile('canais.m3u') || findFile('catalogo.txt');
  if (m3uFile) {
    const lines = fs.readFileSync(m3uFile, 'utf8').split(/\r?\n/);
    let curName = '';
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      if (line.startsWith('#EXTINF')) {
        const idx = line.lastIndexOf(',');
        curName = idx >= 0 ? line.slice(idx + 1).trim() : '';
      } else if (line.startsWith('http://') || line.startsWith('https://')) {
        if (curName) {
          const clean = curName.replace(/\[.*?\]|\(.*?\)|\bFHD\b|\bHD\b|\b4K\b|\bSD\b/gi, '').trim();
          const k = normKey(clean);
          if (k && !map.has(k)) {
            map.set(k, { name: curName, url: line });
          }
        }
        curName = '';
      }
    }
  }
  return map;
}

function matchBroadcast(channelLabel, channelMap) {
  const key = normKey(channelLabel);
  if (!key) return null;
  if (channelMap.has(key)) return channelMap.get(key);
  for (const [k, val] of channelMap.entries()) {
    if (k.includes(key) || key.includes(k)) return val;
  }
  return null;
}

const ESPN_LEAGUES = [
  { slug: 'bra.1', name: 'Brasileirão Série A', sport: 'Futebol' },
  { slug: 'bra.2', name: 'Brasileirão Série B', sport: 'Futebol' },
  { slug: 'bra.copa_do_brasil', name: 'Copa do Brasil', sport: 'Futebol' },
  { slug: 'conmebol.libertadores', name: 'CONMEBOL Libertadores', sport: 'Futebol' },
  { slug: 'conmebol.sudamericana', name: 'CONMEBOL Sudamericana', sport: 'Futebol' },
  { slug: 'uefa.champions', name: 'UEFA Champions League', sport: 'Futebol' },
  { slug: 'eng.1', name: 'Premier League', sport: 'Futebol' },
  { slug: 'esp.1', name: 'LaLiga', sport: 'Futebol' },
  { slug: 'ita.1', name: 'Serie A Italiana', sport: 'Futebol' },
  { slug: 'nba', name: 'NBA', sport: 'Basquete', sportPath: 'basketball' }
];

async function fetchLeagueEvents(league, dateStr, channelMap) {
  const sportPath = league.sportPath || 'soccer';
  const url = `https://site.api.espn.com/apis/site/v2/sports/${sportPath}/${league.slug}/scoreboard?dates=${dateStr}`;
  try {
    const resp = await fetch(url, { signal: AbortSignal.timeout(4500) });
    if (!resp.ok) return [];
    const data = await resp.json();
    const events = data.events || [];

    return events.map(ev => {
      const comp = (ev.competitions && ev.competitions[0]) || {};
      const competitors = comp.competitors || [];
      const home = competitors.find(c => c.homeAway === 'home') || competitors[0] || {};
      const away = competitors.find(c => c.homeAway === 'away') || competitors[1] || {};

      const statusObj = (comp.status && comp.status.type) || {};
      const state = statusObj.state || 'pre'; // pre | in | post
      const isLive = state === 'in';
      const isFinished = state === 'post';

      const dt = new Date(ev.date);
      // Horário de Campo Grande / MS (UTC-4)
      const msTime = new Date(dt.getTime() - 4 * 3600 * 1000);
      const hh = String(msTime.getUTCHours()).padStart(2, '0');
      const mm = String(msTime.getUTCMinutes()).padStart(2, '0');

      const broadcasts = [];
      const bList = comp.broadcasts || [];
      for (const b of bList) {
        const names = b.names || [];
        for (const n of names) {
          const matched = matchBroadcast(n, channelMap);
          broadcasts.push({
            name: n,
            url: matched ? matched.url : '',
            channelName: matched ? matched.name : n
          });
        }
      }
      if (broadcasts.length === 0) {
        const fallbackChannels = league.sport === 'Basquete' ? ['ESPN 2', 'NBA League Pass'] : ['SporTV', 'Premiere', 'ESPN'];
        for (const fc of fallbackChannels) {
          const matched = matchBroadcast(fc, channelMap);
          if (matched) {
            broadcasts.push({ name: fc, url: matched.url, channelName: matched.name });
            break;
          }
        }
        if (broadcasts.length === 0) {
          broadcasts.push({ name: league.sport === 'Basquete' ? 'ESPN' : 'SporTV', url: '', channelName: '' });
        }
      }

      const homeRank = home.curatedRank && home.curatedRank.current && home.curatedRank.current <= 30
        ? `${home.curatedRank.current}º` : '';
      const awayRank = away.curatedRank && away.curatedRank.current && away.curatedRank.current <= 30
        ? `${away.curatedRank.current}º` : '';

      return {
        id: ev.id,
        sport: league.sport,
        league: league.name,
        isLive,
        isFinished,
        time: `${hh}:${mm}`,
        clock: (comp.status && comp.status.displayClock) || statusObj.shortDetail || '',
        progress: isLive ? 62 : 0,
        home: {
          name: (home.team && (home.team.shortDisplayName || home.team.name)) || 'Mandante',
          abbr: (home.team && home.team.abbreviation) || 'MAN',
          logo: (home.team && home.team.logo) || '',
          score: home.score || '0',
          rank: homeRank
        },
        away: {
          name: (away.team && (away.team.shortDisplayName || away.team.name)) || 'Visitante',
          abbr: (away.team && away.team.abbreviation) || 'VIS',
          logo: (away.team && away.team.logo) || '',
          score: away.score || '0',
          rank: awayRank
        },
        channels: broadcasts
      };
    });
  } catch (_) {
    return [];
  }
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 's-maxage=120, stale-while-revalidate=300');

  const channelMap = loadChannelMap();
  const now = new Date();
  const yyyy = now.getUTCFullYear();
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(now.getUTCDate()).padStart(2, '0');
  const dateStr = `${yyyy}${mm}${dd}`;

  const results = await Promise.all(
    ESPN_LEAGUES.map(lg => fetchLeagueEvents(lg, dateStr, channelMap))
  );

  const allEvents = results.flat().filter(e => !e.isFinished);
  const live = allEvents.filter(e => e.isLive);
  const upcoming = allEvents.filter(e => !e.isLive).sort((a, b) => a.time.localeCompare(b.time));

  return res.status(200).json({
    updatedAt: new Date().toISOString(),
    live,
    upcoming
  });
};
