let state = {
  user: null,
  token: localStorage.getItem('tvcampao_token') || '',
  tab: 'inicio',
  selectedCategory: null,
  vod: [],
  channels: [],
  searchResultsVod: null,
  searchResultsChannels: null,
  isSearchingServer: false,
  liveEvents: [],
  upcomingEvents: [],
  liveFilter: 'todos',
  sportFilter: 'Tudo',
  search: '',
  favorites: [],
  searchHistory: [],
  recentWatched: [],
  continueWatching: [],
  currentMedia: null,
  currentEpisode: null,
  selectedSeason: 1,
  audioMode: 'dub',
  pendingResumeTime: 0,
  currentUrl: '',
  altUrls: [],
  altIndex: 0,
  hls: null,
  dataLoaded: false,
  detailItem: null,
  detailTmdb: null,
  detailTrailerKey: '',
  isDetailPlaying: false
};

const TMDB_API_KEY = '4ef0d7355d9ffb5151e987764708ce96';
const _tmdbDetailCache = new Map();

const TAB_TITLES = {
  inicio: 'TvCampão',
  series: 'Séries',
  filmes: 'Filmes',
  animes: 'Animes',
  aovivo: 'Ao vivo',
  esportes: 'Esportes',
  favoritos: 'Favoritos'
};

function getProfileStorageKey() {
  const uname = (state.user && state.user.username) || 'guest';
  return `tvcampao_profile_v1_${uname}`;
}

function loadUserProfileData() {
  try {
    const raw = localStorage.getItem(getProfileStorageKey());
    const parsed = raw ? JSON.parse(raw) : {};
    state.favorites = Array.isArray(parsed.favorites) ? parsed.favorites : [];
    state.searchHistory = Array.isArray(parsed.searchHistory) ? parsed.searchHistory : [];
    state.recentWatched = Array.isArray(parsed.recentWatched) ? parsed.recentWatched : [];
    state.continueWatching = Array.isArray(parsed.continueWatching) ? parsed.continueWatching : [];
  } catch (_) {
    state.favorites = [];
    state.searchHistory = [];
    state.recentWatched = [];
    state.continueWatching = [];
  }
}

function detectDeviceLabel() {
  const ua = navigator.userAgent || '';
  if (/iPhone/i.test(ua)) return 'iPhone';
  if (/iPad/i.test(ua)) return 'iPad';
  if (/Android/i.test(ua)) return 'Android';
  if (/Windows/i.test(ua)) return 'Windows PC';
  if (/Mac/i.test(ua)) return 'Mac';
  return 'Navegador';
}

let _cloudSyncTimer = null;
let _pendingLogEntry = null;

function pushProfileToCloud(payload, logEntry = null) {
  if (!state.user || !state.token) return;
  if (logEntry) _pendingLogEntry = logEntry;

  clearTimeout(_cloudSyncTimer);
  _cloudSyncTimer = setTimeout(async () => {
    const bodyToSend = {
      ...payload,
      newLogEntry: _pendingLogEntry
    };
    _pendingLogEntry = null;
    try {
      await fetch('/api/profile', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${state.token}`
        },
        body: JSON.stringify(bodyToSend)
      });
    } catch (_) {}
  }, 1500);
}

async function syncProfileFromCloud() {
  if (!state.user || !state.token) return;
  try {
    const resp = await fetch('/api/profile', {
      headers: { Authorization: `Bearer ${state.token}` }
    });
    if (!resp.ok) return;
    const data = await resp.json();
    if (!data.ok || !data.profile || data.storage === 'local_only') return;

    const cloud = data.profile;
    const localRaw = localStorage.getItem(getProfileStorageKey());
    const localObj = localRaw ? JSON.parse(localRaw) : {};
    const localUpdated = Number(localObj.updatedAt || 0);
    const cloudUpdated = Number(cloud.updatedAt || 0);

    const localIsEmpty = !(localObj.favorites && localObj.favorites.length) &&
      !(localObj.continueWatching && localObj.continueWatching.length) &&
      !(localObj.recentWatched && localObj.recentWatched.length);

    if (cloudUpdated >= localUpdated || localIsEmpty) {
      state.favorites = Array.isArray(cloud.favorites) ? cloud.favorites : state.favorites;
      state.searchHistory = Array.isArray(cloud.searchHistory) ? cloud.searchHistory : state.searchHistory;
      state.recentWatched = Array.isArray(cloud.recentWatched) ? cloud.recentWatched : state.recentWatched;
      state.continueWatching = Array.isArray(cloud.continueWatching) ? cloud.continueWatching : state.continueWatching;

      localStorage.setItem(getProfileStorageKey(), JSON.stringify({
        favorites: state.favorites,
        searchHistory: state.searchHistory,
        recentWatched: state.recentWatched,
        continueWatching: state.continueWatching,
        updatedAt: cloudUpdated || Date.now()
      }));

      renderSearchHistoryBar();
      renderCurrentTab();
    } else if (localUpdated > cloudUpdated) {
      saveUserProfileData({ action: 'sync', detail: 'Sincronização automática de dispositivo' });
    }
  } catch (_) {}
}

function saveUserProfileData(logEntry = null) {
  if (!state.user) return;
  const payload = {
    favorites: state.favorites.slice(0, 300),
    searchHistory: state.searchHistory.slice(0, 15),
    recentWatched: state.recentWatched.slice(0, 30),
    continueWatching: state.continueWatching.slice(0, 25),
    updatedAt: Date.now()
  };
  localStorage.setItem(getProfileStorageKey(), JSON.stringify(payload));
  const enrichedLog = logEntry ? { ...logEntry, device: detectDeviceLabel() } : null;
  pushProfileToCloud(payload, enrichedLog);
}

function applyUserSession(user, token) {
  state.user = user;
  if (token) {
    state.token = token;
    localStorage.setItem('tvcampao_token', token);
  }
  localStorage.setItem('tvcampao_user', JSON.stringify(user));

  document.getElementById('avatarLetter').textContent = user.avatarLetter || user.displayName[0].toUpperCase();
  document.getElementById('avatarLetter').style.background = user.avatarColor || '#ff6b6b';
  document.getElementById('avatarName').textContent = user.displayName;
  document.getElementById('pdUserTitle').textContent = user.displayName;
  document.getElementById('pdUserHandle').textContent = `@${user.username}`;

  loadUserProfileData();
  renderSearchHistoryBar();
  syncProfileFromCloud();

  document.getElementById('loginScreen').classList.add('hidden');
  document.getElementById('appShell').classList.remove('hidden');

  if (!state.dataLoaded) {
    loadAllData();
  } else {
    renderCurrentTab();
  }
}

async function submitLogin(e) {
  e.preventDefault();
  const username = document.getElementById('loginUsername').value.trim();
  const password = document.getElementById('loginPassword').value.trim();
  const errEl = document.getElementById('loginErrorMsg');
  const btn = document.getElementById('loginSubmitBtn');

  errEl.classList.add('hidden');
  btn.disabled = true;
  btn.textContent = 'Entrando...';

  try {
    const resp = await fetch('/api/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
    const data = await resp.json();
    if (!resp.ok || !data.ok) {
      errEl.textContent = data.error || 'Usuário ou senha inválidos.';
      errEl.classList.remove('hidden');
    } else {
      document.getElementById('loginPassword').value = '';
      applyUserSession(data.user, data.token);
      showToast(`Bem-vindo, ${data.user.displayName}!`);
    }
  } catch (_) {
    errEl.textContent = 'Erro de conexão ao validar login.';
    errEl.classList.remove('hidden');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Entrar';
  }
}

function toggleProfileMenu() {
  document.getElementById('profileDropdown').classList.toggle('hidden');
}

document.addEventListener('click', e => {
  const wrap = document.querySelector('.profile-menu-wrap');
  const dd = document.getElementById('profileDropdown');
  if (wrap && dd && !wrap.contains(e.target)) {
    dd.classList.add('hidden');
  }
});

function logoutUser() {
  closeVodDetails();
  closePlayer();
  document.getElementById('profileDropdown').classList.add('hidden');
  state.user = null;
  state.token = '';
  localStorage.removeItem('tvcampao_token');
  localStorage.removeItem('tvcampao_user');
  document.getElementById('appShell').classList.add('hidden');
  document.getElementById('loginScreen').classList.remove('hidden');
}

function clearUserHistoryPrompt() {
  document.getElementById('profileDropdown').classList.add('hidden');
  state.searchHistory = [];
  state.recentWatched = [];
  state.continueWatching = [];
  saveUserProfileData();
  renderSearchHistoryBar();
  renderCurrentTab();
  showToast('Histórico e progresso limpos!');
}

async function initAuth() {
  const savedToken = localStorage.getItem('tvcampao_token');
  const savedUserRaw = localStorage.getItem('tvcampao_user');

  if (savedToken && savedUserRaw) {
    try {
      const parsedUser = JSON.parse(savedUserRaw);
      applyUserSession(parsedUser, savedToken);
      const resp = await fetch('/api/auth', {
        headers: { Authorization: `Bearer ${savedToken}` }
      });
      if (resp.ok) {
        const data = await resp.json();
        if (data.ok && data.user) {
          applyUserSession(data.user, savedToken);
        }
      } else if (resp.status === 401) {
        logoutUser();
      }
      return;
    } catch (_) {}
  }

  document.getElementById('loginScreen').classList.remove('hidden');
  document.getElementById('appShell').classList.add('hidden');
}

function normText(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function matchesSearch(haystack, query) {
  const q = normText(query);
  if (!q) return true;
  const h = normText(haystack);
  const tokens = q.split(' ').filter(Boolean);
  return tokens.every(t => h.includes(t));
}

function showToast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => t.classList.add('hidden'), 2600);
}

function isFav(id) {
  return state.favorites.includes(String(id));
}

function toggleFavorite(id) {
  const key = String(id);
  if (isFav(key)) {
    state.favorites = state.favorites.filter(x => x !== key);
    showToast('Removido dos favoritos');
  } else {
    state.favorites.push(key);
    showToast('Adicionado aos favoritos');
  }
  saveUserProfileData({ action: 'favorito', detail: `Item ${key}` });
  renderCurrentTab();
}

function toggleCurrentFavorite() {
  if (!state.currentMedia) return;
  toggleFavorite(state.currentMedia.id);
  const btn = document.getElementById('playerFavBtn');
  if (btn) btn.textContent = isFav(state.currentMedia.id) ? '♥' : '♡';
}

/* =========================================================
   HISTÓRICO DE PESQUISAS POR PERFIL
   ========================================================= */
function recordSearchQuery(q) {
  const clean = String(q || '').trim();
  if (clean.length < 2) return;
  state.searchHistory = [
    clean,
    ...state.searchHistory.filter(x => normText(x) !== normText(clean))
  ].slice(0, 12);
  saveUserProfileData({ action: 'busca', detail: clean });
  renderSearchHistoryBar();
}

function removeSearchHistoryItem(idx, ev) {
  if (ev) ev.stopPropagation();
  state.searchHistory.splice(idx, 1);
  saveUserProfileData();
  renderSearchHistoryBar();
}

function renderSearchHistoryBar() {
  const bar = document.getElementById('searchHistoryBar');
  if (!bar) return;
  if (!state.searchHistory.length) {
    bar.classList.add('hidden');
    bar.innerHTML = '';
    return;
  }
  bar.classList.remove('hidden');
  bar.innerHTML = '';
  state.searchHistory.slice(0, 8).forEach((term, idx) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'sh-chip';
    chip.innerHTML = `<span>🕒 ${term}</span><span class="sh-chip-del">✕</span>`;
    chip.onclick = () => {
      const inp = document.getElementById('globalSearch');
      inp.value = term;
      handleSearchInput(term, true);
    };
    chip.querySelector('.sh-chip-del').onclick = ev => removeSearchHistoryItem(idx, ev);
    bar.appendChild(chip);
  });
}

/* =========================================================
   CONTINUAR ASSISTINDO & ASSISTIDOS RECENTEMENTE
   ========================================================= */
function formatSeconds(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  return `${m}:${String(r).padStart(2, '0')}`;
}

function formatRemainingHuman(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `falta ${h}h ${String(m).padStart(2, '0')}`;
  return `falta ${Math.max(1, m)} min`;
}

function recordRecentWatched(mediaObj) {
  if (!mediaObj || !mediaObj.id) return;
  const entry = {
    id: String(mediaObj.id),
    title: mediaObj.title,
    cleanTitle: mediaObj.cleanTitle || mediaObj.title,
    type: mediaObj.type || 'filme',
    year: mediaObj.year || '2026',
    poster: mediaObj.poster || '',
    rating: mediaObj.rating || '7.5',
    category: mediaObj.category || 'Catálogo',
    url: mediaObj.url || mediaObj.url_dub || mediaObj.url_leg || '',
    watchedAt: Date.now()
  };

  state.recentWatched = [
    entry,
    ...state.recentWatched.filter(x => String(x.id) !== entry.id)
  ].slice(0, 24);
  saveUserProfileData({ action: 'assistiu', detail: `${entry.cleanTitle} (${entry.type})` });
}

function savePlaybackProgress(currentTime, duration) {
  if (!state.currentMedia || !state.currentMedia.id) return;
  if (state.currentMedia.type === 'canal') return;
  if (!duration || !isFinite(duration) || duration < 30) return;
  if (currentTime < 5) return;

  const pct = Math.min(100, Math.round((currentTime / duration) * 100));
  const idKey = String(state.currentMedia.id);

  if (pct >= 95) {
    state.continueWatching = state.continueWatching.filter(x => String(x.id) !== idKey);
    saveUserProfileData();
    return;
  }

  const ep = state.currentEpisode;
  const entry = {
    id: idKey,
    title: state.currentMedia.title,
    cleanTitle: state.currentMedia.cleanTitle || state.currentMedia.title,
    type: state.currentMedia.type || 'filme',
    year: state.currentMedia.year || '2026',
    poster: state.currentMedia.poster || '',
    rating: state.currentMedia.rating || '7.5',
    category: state.currentMedia.category || 'Catálogo',
    season: ep ? ep.season : null,
    episode: ep ? ep.episode : null,
    epCode: ep ? ep.code : '',
    audioMode: state.audioMode || 'dub',
    currentTime: Math.floor(currentTime),
    duration: Math.floor(duration),
    progressPct: pct,
    updatedAt: Date.now()
  };

  state.continueWatching = [
    entry,
    ...state.continueWatching.filter(x => String(x.id) !== idKey)
  ].slice(0, 20);
  saveUserProfileData({ action: 'progresso', detail: `${entry.cleanTitle} ${entry.epCode || ''} (${pct}%)` });
}

function removeContinueWatching(id, ev) {
  if (ev) ev.stopPropagation();
  state.continueWatching = state.continueWatching.filter(x => String(x.id) !== String(id));
  saveUserProfileData();
  renderCurrentTab();
}

function resumeFromContinueWatching(cwEntry) {
  const fullItem = state.vod.find(x => String(x.id) === String(cwEntry.id)) || cwEntry;
  openVodDetails(fullItem, true);
}

/* =========================================================
   CONTROLE DE IFRAME EMBED (REDEFLIXAPI) VS PLAYER NATIVO (SAIMO)
   ========================================================= */
function isEmbedPlayerUrl(url) {
  const u = String(url || '').toLowerCase();
  return /redeflixapi\.my\/(?:serie|filme|reel)\//.test(u);
}

function setEmbedIframeUrl(url) {
  const box = document.getElementById('videoBoxWrap');
  const video = document.getElementById('videoPlayer');
  const hud = document.getElementById('playerHudOverlay');
  if (!box || !video) return;

  let iframe = document.getElementById('embedIframePlayer');
  if (!url) {
    if (iframe) {
      iframe.src = 'about:blank';
      iframe.classList.add('hidden');
    }
    video.classList.remove('hidden');
    if (hud) hud.classList.remove('hidden');
    return;
  }

  if (!iframe) {
    iframe = document.createElement('iframe');
    iframe.id = 'embedIframePlayer';
    iframe.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;border:0;background:#000;z-index:12;';
    iframe.setAttribute('allowfullscreen', 'true');
    iframe.setAttribute('allow', 'autoplay; fullscreen; encrypted-media; picture-in-picture');
    box.appendChild(iframe);
  }

  video.pause();
  video.removeAttribute('src');
  video.classList.add('hidden');
  if (hud) hud.classList.add('hidden');

  iframe.classList.remove('hidden');
  iframe.src = url;
}

/* =========================================================
   TELA DE DETALHES CINEMATOGRÁFICA + SPLIT VIEW (VOD)
   ========================================================= */
function resolvePlayableVodItem(item) {
  if (!item) return null;
  let target = item;
  const hasStream = Boolean(
    target.url_dub ||
    target.url_leg ||
    (Array.isArray(target.episodes) && target.episodes.length > 0)
  );
  if (!hasStream) {
    const cleanKey = normText(target.cleanTitle || target.title);
    const fallbackMatch = state.vod.find(x =>
      x !== target &&
      normText(x.cleanTitle || x.title) === cleanKey &&
      Boolean(x.url_dub || x.url_leg || (x.episodes && x.episodes.length > 0))
    );
    if (fallbackMatch) target = fallbackMatch;
  }
  return target;
}

function getVodLangBadgeText(item) {
  const hasDub = Boolean(item.url_dub || (Array.isArray(item.episodes) && item.episodes.some(e => e.url_dub || e.url)));
  const hasLeg = Boolean(item.url_leg || (Array.isArray(item.episodes) && item.episodes.some(e => e.url_leg)));
  if (hasDub && hasLeg) return 'DUB · LEG';
  if (hasLeg) return 'LEG';
  return 'DUB';
}

async function fetchTmdbRichDetails(item) {
  const isSerie = item.type === 'serie' || item.type === 'anime';
  const mediaType = isSerie ? 'tv' : 'movie';
  let tmdbId = item.tmdbId ? String(item.tmdbId) : '';

  const cacheKey = `${mediaType}:${tmdbId || normText(item.cleanTitle || item.title)}:${item.year || ''}`;
  if (_tmdbDetailCache.has(cacheKey)) {
    return _tmdbDetailCache.get(cacheKey);
  }

  try {
    if (!tmdbId) {
      const q = encodeURIComponent(item.cleanTitle || item.title);
      const yrParam = item.year && /^\d{4}$/.test(item.year) ? (isSerie ? `&first_air_date_year=${item.year}` : `&year=${item.year}`) : '';
      const searchUrl = `https://api.themoviedb.org/3/search/${mediaType}?api_key=${TMDB_API_KEY}&language=pt-BR&query=${q}${yrParam}`;
      const sResp = await fetch(searchUrl);
      if (sResp.ok) {
        const sData = await sResp.json();
        const first = (sData.results || [])[0];
        if (first && first.id) tmdbId = String(first.id);
      }
    }

    if (!tmdbId) return null;

    const detailUrl = `https://api.themoviedb.org/3/${mediaType}/${tmdbId}?api_key=${TMDB_API_KEY}&language=pt-BR&append_to_response=credits,videos,recommendations`;
    const resp = await fetch(detailUrl);
    if (!resp.ok) return null;
    const data = await resp.json();

    let collectionParts = [];
    if (data.belongs_to_collection && data.belongs_to_collection.id) {
      try {
        const colResp = await fetch(`https://api.themoviedb.org/3/collection/${data.belongs_to_collection.id}?api_key=${TMDB_API_KEY}&language=pt-BR`);
        if (colResp.ok) {
          const colData = await colResp.json();
          collectionParts = Array.isArray(colData.parts) ? colData.parts : [];
        }
      } catch (_) {}
    }

    const enriched = { ...data, _collectionParts: collectionParts };
    _tmdbDetailCache.set(cacheKey, enriched);
    return enriched;
  } catch (_) {
    return null;
  }
}

function closeVodDetails() {
  const screen = document.getElementById('vodDetailScreen');
  if (!screen || screen.classList.contains('hidden')) return;

  setEmbedIframeUrl(null);

  const video = document.getElementById('videoPlayer');
  if (video && !video.paused) {
    savePlaybackProgress(video.currentTime, video.duration);
    video.pause();
  }
  if (state.hls) {
    state.hls.destroy();
    state.hls = null;
  }

  const dock = document.getElementById('playerOverlay');
  const videoBox = document.getElementById('videoBoxWrap');
  if (dock && videoBox && videoBox.parentElement !== dock) {
    dock.insertBefore(videoBox, dock.firstChild);
  }
  if (dock) dock.classList.add('hidden');

  state.detailItem = null;
  state.detailTmdb = null;
  state.detailTrailerKey = '';
  state.isDetailPlaying = false;

  screen.classList.add('hidden');
  screen.classList.remove('is-playing');
  document.getElementById('mainContent').classList.remove('hidden');
  renderCurrentTab();
}

function handleHudBack() {
  if (state.isDetailPlaying && state.detailItem) {
    exitDetailPlayingToHero();
  } else {
    closeVodDetails();
  }
}

function exitDetailPlayingToHero() {
  setEmbedIframeUrl(null);
  const video = document.getElementById('videoPlayer');
  if (video) {
    savePlaybackProgress(video.currentTime, video.duration);
    video.pause();
  }
  state.isDetailPlaying = false;
  const screen = document.getElementById('vodDetailScreen');
  if (screen) screen.classList.remove('is-playing');
  document.getElementById('vdRightStage').classList.add('hidden');
  updateVodDetailProgressUI();
}

async function openVodDetails(rawItem, autoPlay = false) {
  const item = resolvePlayableVodItem(rawItem);
  if (!item) return;

  const hasAnyStream = Boolean(
    item.url_dub ||
    item.url_leg ||
    (Array.isArray(item.episodes) && item.episodes.length > 0)
  );
  if (!hasAnyStream) {
    showToast('Este título está no fichas.txt, mas não possui link ativo nas listas da pasta vod/.');
    return;
  }

  const dock = document.getElementById('playerOverlay');
  if (dock) dock.classList.add('hidden');

  state.detailItem = item;
  state.detailTmdb = null;
  state.detailTrailerKey = '';
  state.isDetailPlaying = false;

  const cwSaved = state.continueWatching.find(x => String(x.id) === String(item.id));
  if (cwSaved && cwSaved.audioMode) {
    state.audioMode = cwSaved.audioMode;
  } else {
    state.audioMode = item.url_dub ? 'dub' : 'leg';
  }

  const screen = document.getElementById('vodDetailScreen');
  screen.classList.remove('hidden', 'is-playing');
  document.getElementById('vdRightStage').classList.add('hidden');
  document.getElementById('mainContent').classList.add('hidden');
  window.scrollTo({ top: 0, behavior: 'smooth' });

  renderVodDetailBaseUI(item, null);

  if (autoPlay) {
    startVodPlaybackFromDetail(false);
  }

  const tmdbData = await fetchTmdbRichDetails(item);
  if (state.detailItem && String(state.detailItem.id) === String(item.id) && tmdbData) {
    state.detailTmdb = tmdbData;
    renderVodDetailBaseUI(item, tmdbData);
  }
}

function renderVodDetailBaseUI(item, tmdb) {
  const isSerie = item.type === 'serie' || item.type === 'anime';
  const typeLabel = item.type === 'anime' ? 'ANIME' : (isSerie ? 'SÉRIE' : 'FILME');
  const favLabel = isFav(item.id) ? ' • Minha lista ✓' : '';
  document.getElementById('vdBreadcrumb').textContent = `${typeLabel} • ${(item.category || 'CATÁLOGO').toUpperCase()}${favLabel}`;
  document.getElementById('vdTitle').textContent = item.cleanTitle || item.title;

  const backdropEl = document.getElementById('vdHeroBackdrop');
  const backdropUrl = (tmdb && tmdb.backdrop_path)
    ? `https://image.tmdb.org/t/p/original${tmdb.backdrop_path}`
    : (item.poster || '');
  backdropEl.style.backgroundImage = backdropUrl ? `url("${backdropUrl}")` : 'none';

  const posterUrl = (tmdb && tmdb.poster_path)
    ? `https://image.tmdb.org/t/p/w342${tmdb.poster_path}`
    : (item.poster || '');
  const floatPoster = document.getElementById('vdFloatingPoster');
  floatPoster.innerHTML = posterUrl ? `<img src="${posterUrl}" alt="${item.cleanTitle}">` : '';

  const chipsEl = document.getElementById('vdMetaChips');
  const ratingVal = (tmdb && tmdb.vote_average) ? Number(tmdb.vote_average).toFixed(1) : (item.rating || '7.5');
  const genresList = (tmdb && Array.isArray(tmdb.genres) && tmdb.genres.length)
    ? tmdb.genres.map(g => g.name)
    : (item.genres || [item.category || 'Catálogo']);

  chipsEl.innerHTML = `
    <span class="vd-chip">${item.year || '2026'}</span>
    <span class="vd-chip rating-chip">★ ${String(ratingVal).replace('.', ',')}</span>
    ${genresList.slice(0, 4).map(g => `<span class="vd-chip">${g}</span>`).join('')}
  `;

  const synopsisText = (tmdb && tmdb.overview && tmdb.overview.trim().length > 15)
    ? tmdb.overview
    : (item.synopsis || `${item.cleanTitle} disponível no catálogo TvCampão.`);
  document.getElementById('vdSynopsis').textContent = synopsisText;

  const creditsBox = document.getElementById('vdCreditsBox');
  const dirRow = document.getElementById('vdDirectorRow');
  const castRow = document.getElementById('vdCastRow');
  if (tmdb && tmdb.credits) {
    const directors = (tmdb.credits.crew || [])
      .filter(c => c.job === 'Director')
      .map(c => c.name)
      .slice(0, 3);
    const createdBy = (tmdb.created_by || []).map(c => c.name).slice(0, 3);
    const dirNames = directors.length ? directors : createdBy;
    const castNames = (tmdb.credits.cast || []).map(c => c.name).slice(0, 5);

    if (dirNames.length) {
      dirRow.classList.remove('hidden');
      document.getElementById('vdDirectorVal').textContent = dirNames.join(', ');
    } else {
      dirRow.classList.add('hidden');
    }

    if (castNames.length) {
      castRow.classList.remove('hidden');
      document.getElementById('vdCastVal').textContent = castNames.join(', ');
    } else {
      castRow.classList.add('hidden');
    }

    creditsBox.classList.toggle('hidden', !dirNames.length && !castNames.length);
  } else {
    creditsBox.classList.add('hidden');
  }

  const hasDub = Boolean(item.url_dub || (Array.isArray(item.episodes) && item.episodes.some(e => e.url_dub || e.url)));
  const hasLeg = Boolean(item.url_leg || (Array.isArray(item.episodes) && item.episodes.some(e => e.url_leg)));
  const audioBox = document.getElementById('vdAudioToggle');
  audioBox.classList.toggle('hidden', !(hasDub && hasLeg));
  document.getElementById('vdBtnDub').classList.toggle('active', state.audioMode === 'dub');
  document.getElementById('vdBtnLeg').classList.toggle('active', state.audioMode === 'leg');

  const trailerBtn = document.getElementById('vdTrailerBtn');
  state.detailTrailerKey = '';
  if (tmdb && tmdb.videos && Array.isArray(tmdb.videos.results)) {
    const ytTrailer =
      tmdb.videos.results.find(v => v.site === 'YouTube' && v.type === 'Trailer') ||
      tmdb.videos.results.find(v => v.site === 'YouTube');
    if (ytTrailer && ytTrailer.key) {
      state.detailTrailerKey = ytTrailer.key;
    }
  }
  trailerBtn.classList.toggle('hidden', !state.detailTrailerKey);

  const favBtn = document.getElementById('vdFavBtn');
  favBtn.textContent = isFav(item.id) ? '♥' : '♡';
  favBtn.classList.toggle('is-fav', isFav(item.id));

  updateVodDetailProgressUI();
  renderVodDetailEpisodes(item);
  renderVodDetailCollection(item, tmdb);
  renderVodDetailSimilar(item, tmdb);
}

function updateVodDetailProgressUI() {
  const item = state.detailItem;
  if (!item) return;
  const cw = state.continueWatching.find(x => String(x.id) === String(item.id));
  const primaryLabel = document.getElementById('vdPlayPrimaryLabel');
  const restartBtn = document.getElementById('vdRestartBtn');
  const progMeta = document.getElementById('vdProgressMeta');
  const remText = document.getElementById('vdRemainingText');

  if (cw && cw.currentTime > 10) {
    const epPrefix = cw.epCode ? `${cw.epCode} • ` : '';
    primaryLabel.textContent = `Continuar de ${epPrefix}${formatSeconds(cw.currentTime)}`;
    restartBtn.classList.remove('hidden');
    progMeta.classList.remove('hidden');
    remText.textContent = formatRemainingHuman((cw.duration || 0) - cw.currentTime);
  } else {
    primaryLabel.textContent = 'Assistir';
    restartBtn.classList.add('hidden');
    progMeta.classList.add('hidden');
  }
}

function selectVodDetailAudio(mode) {
  state.audioMode = mode;
  document.getElementById('vdBtnDub').classList.toggle('active', mode === 'dub');
  document.getElementById('vdBtnLeg').classList.toggle('active', mode === 'leg');

  if (state.isDetailPlaying && state.detailItem) {
    const video = document.getElementById('videoPlayer');
    if (video && video.currentTime > 5) {
      state.pendingResumeTime = Math.floor(video.currentTime);
    }
    if (state.currentEpisode) {
      playEpisodeInsideDetail(state.detailItem, state.currentEpisode, true);
    } else {
      startVodPlaybackFromDetail(false, true);
    }
  }
}

function toggleVodDetailFavorite() {
  if (!state.detailItem) return;
  toggleFavorite(state.detailItem.id);
  const f = isFav(state.detailItem.id);
  document.getElementById('vdFavBtn').textContent = f ? '♥' : '♡';
  document.getElementById('vdFavBtn').classList.toggle('is-fav', f);
  const sfFav = document.getElementById('vdStageFavBtn');
  if (sfFav) {
    sfFav.textContent = f ? '♥' : '♡';
    sfFav.classList.toggle('is-fav', f);
  }
}

function markVodAsWatched() {
  if (!state.detailItem) return;
  const idKey = String(state.detailItem.id);
  state.continueWatching = state.continueWatching.filter(x => String(x.id) !== idKey);
  recordRecentWatched(state.detailItem);
  saveUserProfileData();
  updateVodDetailProgressUI();
  showToast('Marcado como assistido!');
}

function removeVodFromContinue() {
  if (!state.detailItem) return;
  const idKey = String(state.detailItem.id);
  state.continueWatching = state.continueWatching.filter(x => String(x.id) !== idKey);
  saveUserProfileData();
  updateVodDetailProgressUI();
  showToast('Removido de Continuar assistindo');
}

function openTrailerModal() {
  if (!state.detailTrailerKey) return;
  const modal = document.getElementById('trailerModal');
  const iframe = document.getElementById('trailerIframe');
  document.getElementById('trailerModalTitle').textContent = `${state.detailItem.cleanTitle} — Trailer`;
  iframe.src = `https://www.youtube.com/embed/${state.detailTrailerKey}?autoplay=1&rel=0`;
  modal.classList.remove('hidden');
}

function closeTrailerModal() {
  const modal = document.getElementById('trailerModal');
  const iframe = document.getElementById('trailerIframe');
  iframe.src = '';
  modal.classList.add('hidden');
}

function renderVodDetailEpisodes(item) {
  const block = document.getElementById('vdEpisodesBlock');
  const seasonTabs = document.getElementById('vdSeasonTabs');
  const epList = document.getElementById('vdEpisodesList');
  const countLabel = document.getElementById('vdSeasonCountLabel');

  const rawEps = item.episodes || [];
  if (!rawEps.length) {
    block.classList.add('hidden');
    return;
  }

  block.classList.remove('hidden');
  const parsedEps = rawEps.map((ep, idx) => parseEpisodeMeta(ep, idx));
  const seasonsMap = new Map();
  parsedEps.forEach(ep => {
    if (!seasonsMap.has(ep.season)) seasonsMap.set(ep.season, []);
    seasonsMap.get(ep.season).push(ep);
  });

  const seasonNumbers = Array.from(seasonsMap.keys()).sort((a, b) => a - b);
  if (!seasonsMap.has(state.selectedSeason)) {
    state.selectedSeason = seasonNumbers[0];
  }

  const currentSeasonEps = seasonsMap.get(state.selectedSeason) || [];
  countLabel.textContent = `${seasonNumbers.length} temp. • ${currentSeasonEps.length} eps`;

  seasonTabs.innerHTML = '';
  seasonNumbers.forEach(sNum => {
    const btn = document.createElement('button');
    btn.className = `season-tab-btn ${sNum === state.selectedSeason ? 'active' : ''}`;
    btn.textContent = `Temp. ${sNum}`;
    btn.onclick = () => {
      state.selectedSeason = sNum;
      renderVodDetailEpisodes(item);
    };
    seasonTabs.appendChild(btn);
  });

  epList.innerHTML = '';
  currentSeasonEps.forEach(ep => {
    const isPlaying =
      state.isDetailPlaying &&
      state.currentEpisode &&
      state.currentEpisode.season === ep.season &&
      state.currentEpisode.episode === ep.episode;

    const tags = [];
    if (ep.url_dub || ep.url) tags.push('DUB');
    if (ep.url_leg) tags.push('LEG');

    const row = document.createElement('button');
    row.className = `ep-row-card ${isPlaying ? 'active' : ''}`;
    row.innerHTML = `
      <div class="ep-num-badge">${ep.episode}</div>
      <div class="ep-row-info">
        <div class="ep-row-title">Episódio ${ep.episode}</div>
        <div class="ep-row-sub">
          <span>${ep.code}</span>
          ${tags.map(t => `<span class="ep-audio-tag">${t}</span>`).join('')}
        </div>
      </div>
      <div class="ep-play-icon">${isPlaying ? '❚❚' : '▶'}</div>
    `;
    row.onclick = () => playEpisodeInsideDetail(item, ep, false);
    epList.appendChild(row);
  });
}

function renderVodDetailCollection(item, tmdb) {
  const block = document.getElementById('vdCollectionBlock');
  const row = document.getElementById('vdCollectionRow');
  if (!tmdb || !tmdb.belongs_to_collection || !Array.isArray(tmdb._collectionParts) || tmdb._collectionParts.length < 2) {
    block.classList.add('hidden');
    return;
  }

  const parts = [...tmdb._collectionParts].sort((a, b) => String(a.release_date || '').localeCompare(String(b.release_date || '')));
  const availableParts = parts.map((p, idx) => {
    const pTitleNorm = normText(p.title || p.original_title || '');
    const catalogMatch = state.vod.find(v =>
      (v.tmdbId && String(v.tmdbId) === String(p.id)) ||
      normText(v.cleanTitle || v.title) === pTitleNorm
    );
    return { part: p, idx: idx + 1, catalogMatch };
  }).filter(x => x.catalogMatch);

  if (availableParts.length < 2) {
    block.classList.add('hidden');
    return;
  }

  block.classList.remove('hidden');
  document.getElementById('vdCollectionKicker').textContent = `PARTE DA COLEÇÃO • ${availableParts.length} FILMES NA LISTA`;
  document.getElementById('vdCollectionTitle').textContent = tmdb.belongs_to_collection.name || 'Coleção';

  row.innerHTML = '';
  const curIdx = availableParts.findIndex(x => String(x.catalogMatch.id) === String(item.id));

  availableParts.forEach(({ part, idx, catalogMatch }, arrIdx) => {
    const isCurrent = String(catalogMatch.id) === String(item.id);
    const isNext = curIdx >= 0 && arrIdx === curIdx + 1;
    const pUrl = catalogMatch.poster || (part.poster_path ? `https://image.tmdb.org/t/p/w342${part.poster_path}` : '');

    const card = document.createElement('div');
    card.className = `vd-mini-card ${isCurrent ? 'is-current' : ''}`;
    card.innerHTML = `
      <div class="vd-mini-poster">
        ${pUrl ? `<img src="${pUrl}" alt="" loading="lazy">` : `<div class="poster-fallback">${catalogMatch.cleanTitle}</div>`}
      </div>
      <div class="vd-mini-card-title">${idx} · ${catalogMatch.cleanTitle}</div>
      ${isNext ? `<div class="vd-mini-card-next">Próximo</div>` : ''}
    `;
    card.onclick = () => {
      if (!isCurrent) openVodDetails(catalogMatch, false);
    };
    row.appendChild(card);
  });
}

function renderVodDetailSimilar(item, tmdb) {
  const block = document.getElementById('vdSimilarBlock');
  const row = document.getElementById('vdSimilarRow');

  let matchedItems = [];
  if (tmdb && tmdb.recommendations && Array.isArray(tmdb.recommendations.results)) {
    for (const rec of tmdb.recommendations.results) {
      const rNorm = normText(rec.title || rec.name || rec.original_title || '');
      const found = state.vod.find(v =>
        String(v.id) !== String(item.id) &&
        ((v.tmdbId && String(v.tmdbId) === String(rec.id)) || normText(v.cleanTitle || v.title) === rNorm)
      );
      if (found && !matchedItems.includes(found)) {
        matchedItems.push(found);
      }
      if (matchedItems.length >= 14) break;
    }
  }

  if (matchedItems.length < 8) {
    const sameCat = state.vod.filter(v =>
      String(v.id) !== String(item.id) &&
      v.type === item.type &&
      v.category === item.category &&
      !matchedItems.includes(v)
    );
    matchedItems = [...matchedItems, ...sameCat.slice(0, 14 - matchedItems.length)];
  }

  if (!matchedItems.length) {
    block.classList.add('hidden');
    return;
  }

  block.classList.remove('hidden');
  row.innerHTML = '';

  matchedItems.forEach(sim => {
    const badge = getVodLangBadgeText(sim);
    const card = document.createElement('div');
    card.className = 'vd-mini-card';
    card.innerHTML = `
      <div class="vd-mini-poster">
        ${sim.poster ? `<img src="${sim.poster}" alt="" loading="lazy">` : `<div class="poster-fallback">${sim.cleanTitle}</div>`}
        <span class="vd-lang-badge">${badge}</span>
      </div>
      <div class="vd-mini-card-title">${sim.cleanTitle || sim.title}</div>
      <div class="vd-mini-card-sub">${sim.year || '2026'} · <span class="star-gold">★</span> ${String(sim.rating || '7.5').replace('.', ',')}</div>
    `;
    card.onclick = () => openVodDetails(sim, false);
    row.appendChild(card);
  });
}

function mountVideoBoxIntoDetailStage() {
  const slot = document.getElementById('vdPlayerSlot');
  const videoBox = document.getElementById('videoBoxWrap');
  if (slot && videoBox && videoBox.parentElement !== slot) {
    slot.appendChild(videoBox);
  }
  const screen = document.getElementById('vodDetailScreen');
  screen.classList.add('is-playing');
  document.getElementById('vdRightStage').classList.remove('hidden');
  state.isDetailPlaying = true;
}

function renderDetailStageFooter(item, activeUrl) {
  document.getElementById('vdStagePoster').src = item.poster || '';
  document.getElementById('vdStageTitle').textContent = item.title || item.cleanTitle;
  document.getElementById('vdStageSub').textContent = `♦ ${item.category || 'Catálogo'}`;

  const sfFav = document.getElementById('vdStageFavBtn');
  sfFav.textContent = isFav(item.id) ? '♥' : '♡';
  sfFav.classList.toggle('is-fav', isFav(item.id));

  const pillsRow = document.getElementById('vdServerPills');
  pillsRow.innerHTML = '';

  const sources = [];
  const dubList = state.currentEpisode
    ? [state.currentEpisode.url_dub, ...(state.currentEpisode.alt_urls || [])].filter(Boolean)
    : [item.url_dub, ...(item.alt_urls || [])].filter(Boolean);
  const legUrl = state.currentEpisode ? state.currentEpisode.url_leg : item.url_leg;

  const uniqueDub = Array.from(new Set(dubList)).filter(u => u !== legUrl);
  uniqueDub.slice(0, 3).forEach((u, idx) => {
    sources.push({ label: idx === 0 ? 'Padrão' : `Opção ${idx + 1}`, url: u, mode: 'dub' });
  });
  if (legUrl) {
    sources.push({ label: 'Legendado', url: legUrl, mode: 'leg' });
  }

  sources.forEach(src => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `vd-srv-btn ${src.url === activeUrl ? 'active' : ''}`;
    btn.textContent = src.label;
    btn.onclick = () => {
      const video = document.getElementById('videoPlayer');
      if (video && video.currentTime > 5) {
        state.pendingResumeTime = Math.floor(video.currentTime);
      }
      state.audioMode = src.mode;
      document.getElementById('vdBtnDub').classList.toggle('active', src.mode === 'dub');
      document.getElementById('vdBtnLeg').classList.toggle('active', src.mode === 'leg');
      renderDetailStageFooter(item, src.url);
      startStream({
        id: item.id,
        title: item.cleanTitle || item.title,
        subtitle: `${item.category} • ${src.label}`,
        url: src.url,
        altUrls: item.alt_urls || []
      }, true);
    };
    pillsRow.appendChild(btn);
  });
}

function playEpisodeInsideDetail(item, epMeta, keepResume = false) {
  if (!keepResume) state.pendingResumeTime = 0;
  state.currentMedia = item;
  state.currentEpisode = epMeta;
  state.selectedSeason = epMeta.season;

  const chosenUrl = state.audioMode === 'leg'
    ? (epMeta.url_leg || epMeta.url_dub || epMeta.url)
    : (epMeta.url_dub || epMeta.url || epMeta.url_leg);

  mountVideoBoxIntoDetailStage();
  recordRecentWatched(item);
  renderVodDetailEpisodes(item);
  renderDetailStageFooter(item, chosenUrl);

  startStream({
    id: item.id,
    title: `${item.cleanTitle} — T${String(epMeta.season).padStart(2, '0')}E${String(epMeta.episode).padStart(2, '0')}`,
    subtitle: `Temporada ${epMeta.season} • Episódio ${epMeta.episode}`,
    url: chosenUrl,
    altUrls: epMeta.alt_urls || []
  }, true);
}

function startVodPlaybackFromDetail(fromBeginning = false, keepCurrentTime = false) {
  const item = state.detailItem;
  if (!item) return;

  const cwSaved = state.continueWatching.find(x => String(x.id) === String(item.id));

  if (fromBeginning) {
    state.pendingResumeTime = 0;
  } else if (!keepCurrentTime) {
    state.pendingResumeTime = cwSaved ? (cwSaved.currentTime || 0) : 0;
  }

  state.currentMedia = item;

  if (Array.isArray(item.episodes) && item.episodes.length > 0) {
    const parsedEps = item.episodes.map((ep, idx) => parseEpisodeMeta(ep, idx));
    let targetEp = parsedEps[0];
    if (!fromBeginning && cwSaved && cwSaved.season && cwSaved.episode) {
      targetEp = parsedEps.find(e => e.season === cwSaved.season && e.episode === cwSaved.episode) || parsedEps[0];
    }
    playEpisodeInsideDetail(item, targetEp, !fromBeginning);
    return;
  }

  state.currentEpisode = null;
  const chosenUrl = state.audioMode === 'leg'
    ? (item.url_leg || item.url_dub)
    : (item.url_dub || item.url_leg);

  mountVideoBoxIntoDetailStage();
  recordRecentWatched(item);
  renderDetailStageFooter(item, chosenUrl);

  startStream({
    id: item.id,
    title: item.cleanTitle || item.title,
    subtitle: `${item.year || '2026'} • ${item.category || 'Filme'}`,
    url: chosenUrl,
    altUrls: item.alt_urls || []
  }, true);
}

/* =========================================================
   NAVEGAÇÃO DE ABAS E CARDS
   ========================================================= */
function switchTab(tab) {
  state.tab = tab;
  state.selectedCategory = null;
  document.getElementById('headerTitle').textContent = TAB_TITLES[tab] || 'TvCampão';

  document.querySelectorAll('.b-tab').forEach(b => {
    b.classList.toggle('active', b.dataset.tab === tab);
  });
  document.querySelectorAll('.d-nav-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.tab === tab);
  });

  document.getElementById('vodView').classList.toggle('hidden', !['inicio', 'series', 'filmes', 'animes', 'favoritos'].includes(tab));
  document.getElementById('liveTvView').classList.toggle('hidden', tab !== 'aovivo');
  document.getElementById('sportsView').classList.toggle('hidden', tab !== 'esportes');

  window.scrollTo({ top: 0, behavior: 'smooth' });
  renderCurrentTab();
}

function renderCurrentTab() {
  if (!state.user) return;
  if (['inicio', 'series', 'filmes', 'animes', 'favoritos'].includes(state.tab)) {
    renderVodView();
  } else if (state.tab === 'aovivo') {
    renderLiveTvView();
  } else if (state.tab === 'esportes') {
    renderSportsView();
  }
}

function createContinueCard(cw) {
  const safeTitle = (cw.cleanTitle || cw.title).replace(/'/g, '');
  const posterHtml = cw.poster
    ? `<img src="${cw.poster}" alt="${safeTitle}" loading="lazy" onerror="this.outerHTML='<div class=\'poster-fallback\'>${safeTitle}</div>'">`
    : `<div class="poster-fallback">${safeTitle}</div>`;

  const badgeText = cw.epCode ? `${cw.epCode} • ${formatSeconds(cw.currentTime)}` : formatSeconds(cw.currentTime);
  const div = document.createElement('div');
  div.className = 'poster-card regular-card';
  div.innerHTML = `
    <div class="poster-img-wrap">
      ${posterHtml}
      <button type="button" class="cw-remove-btn" title="Remover">✕</button>
      <span class="cw-badge-tag">▶ ${badgeText}</span>
      <div class="cw-progress-track">
        <div class="cw-progress-fill" style="width:${cw.progressPct || 15}%"></div>
      </div>
    </div>
    <div class="card-title-text">${cw.cleanTitle || cw.title}</div>
    <div class="card-meta-text">${cw.epCode ? `Episódio ${cw.episode} • ` : ''}Restam ${formatSeconds((cw.duration || 0) - (cw.currentTime || 0))}</div>
  `;
  div.querySelector('.cw-remove-btn').onclick = ev => removeContinueWatching(cw.id, ev);
  div.onclick = () => resumeFromContinueWatching(cw);
  return div;
}

function createPosterCard(item, topRank = null) {
  const safeTitle = (item.cleanTitle || item.title).replace(/'/g, '');
  const posterHtml = item.poster
    ? `<img src="${item.poster}" alt="${safeTitle}" loading="lazy" onerror="this.outerHTML='<div class=\'poster-fallback\'>${safeTitle}</div>'">`
    : `<div class="poster-fallback">${safeTitle}</div>`;

  const cardInner = `
    <div class="poster-card ${topRank ? '' : 'regular-card'}">
      <div class="poster-img-wrap">${posterHtml}</div>
      <div class="card-title-text">${item.title}</div>
      <div class="card-meta-text">${item.year} · <span class="star-gold">★</span> ${String(item.rating || '7.5').replace('.', ',')}</div>
    </div>
  `;

  if (topRank) {
    const wrap = document.createElement('div');
    wrap.className = 'top10-card';
    wrap.innerHTML = `<span class="top10-number">${topRank}</span>${cardInner}`;
    wrap.onclick = () => openVodDetails(item, false);
    return wrap;
  }

  const div = document.createElement('div');
  div.innerHTML = cardInner.trim();
  const el = div.firstChild;
  el.onclick = () => {
    if (item.type === 'canal' && item.url) {
      openChannelPlayer(item);
    } else {
      const full = state.vod.find(v => String(v.id) === String(item.id)) || item;
      openVodDetails(full, false);
    }
  };
  return el;
}

function renderContinueRow(container, items) {
  if (!items.length) return;
  const sec = document.createElement('div');
  sec.className = 'vod-row-section';
  sec.innerHTML = `
    <div class="row-header">
      <h2 class="row-title">Continuar assistindo</h2>
      <span class="row-subtitle">de onde ${state.user.displayName} parou</span>
    </div>
    <div class="horizontal-scroller"></div>
  `;
  const scroller = sec.querySelector('.horizontal-scroller');
  items.forEach(cw => scroller.appendChild(createContinueCard(cw)));
  container.appendChild(sec);
}

function renderVodRow(container, title, subtitle, items, isTop10 = false) {
  if (!items.length) return;
  const sec = document.createElement('div');
  sec.className = 'vod-row-section';
  sec.innerHTML = `
    <div class="row-header">
      <h2 class="row-title">${title}</h2>
      ${subtitle ? `<span class="row-subtitle">${subtitle}</span>` : ''}
    </div>
    <div class="horizontal-scroller"></div>
  `;
  const scroller = sec.querySelector('.horizontal-scroller');
  items.slice(0, isTop10 ? 10 : 24).forEach((item, idx) => {
    scroller.appendChild(createPosterCard(item, isTop10 ? idx + 1 : null));
  });
  container.appendChild(sec);
}

function renderVodSearchGrid(container, title, subtitle, items) {
  const sec = document.createElement('div');
  sec.className = 'vod-row-section';
  sec.innerHTML = `
    <div class="row-header">
      <h2 class="row-title">${title}</h2>
      ${subtitle ? `<span class="row-subtitle">${subtitle}</span>` : ''}
    </div>
    <div class="search-results-grid"></div>
  `;
  const grid = sec.querySelector('.search-results-grid');
  items.slice(0, 120).forEach(item => {
    grid.appendChild(createPosterCard(item, null));
  });
  container.appendChild(sec);
}

function isItemPlayable(item) {
  if (!item) return false;
  if (item.type === 'canal') return Boolean(item.url);
  return Boolean(
    (item.url_dub && item.url_dub.startsWith('http')) ||
    (item.url_leg && item.url_leg.startsWith('http')) ||
    (Array.isArray(item.episodes) && item.episodes.length > 0)
  );
}

const VOD_CATEGORY_DEFS = [
  { id: 'lancamentos', label: 'Lançamentos', subtitle: 'recém-chegados ao catálogo', match: item => ['2026', '2025'].includes(String(item.year || '')) },
  { id: 'legendados', label: 'Legendados', subtitle: 'áudio original com legenda', match: item => Boolean(item.url_leg) || (Array.isArray(item.episodes) && item.episodes.some(e => e.url_leg)) },
  { id: '4k', label: '4K', subtitle: 'alta definição e HDR', match: item => /\b(4k|uhd|hdr)\b/i.test(`${item.title} ${item.category} ${(item.genres || []).join(' ')}`) },
  { id: 'acao', label: 'Ação e aventura', subtitle: 'os mais vistos do gênero', match: item => /a[cç][aã]o|aventura|action|adventure/i.test(`${item.category} ${(item.genres || []).join(' ')}`) },
  { id: 'comedia', label: 'Comédia', subtitle: 'os mais vistos do gênero', match: item => /com[eé]dia|comedy/i.test(`${item.category} ${(item.genres || []).join(' ')}`) },
  { id: 'drama', label: 'Drama', subtitle: 'os mais vistos do gênero', match: item => /drama/i.test(`${item.category} ${(item.genres || []).join(' ')}`) },
  { id: 'terror', label: 'Terror e suspense', subtitle: 'os mais vistos do gênero', match: item => /terror|horror|suspense|thriller|mist[eé]rio/i.test(`${item.category} ${(item.genres || []).join(' ')}`) },
  { id: 'animacao', label: 'Animação e infantil', subtitle: 'os mais vistos do gênero', match: item => /anima[cç][aã]o|infantil|fam[ií]lia|kids|animation|family/i.test(`${item.category} ${(item.genres || []).join(' ')}`) },
  { id: 'ficcao', label: 'Ficção e fantasia', subtitle: 'os mais vistos do gênero', match: item => /fic[cç][aã]o|fantasia|sci-fi|science fiction|fantasy/i.test(`${item.category} ${(item.genres || []).join(' ')}`) },
  { id: 'romance', label: 'Romance', subtitle: 'os mais vistos do gênero', match: item => /romance/i.test(`${item.category} ${(item.genres || []).join(' ')}`) },
  { id: 'crime', label: 'Crime e policial', subtitle: 'os mais vistos do gênero', match: item => /crime|policial|m[aá]fia/i.test(`${item.category} ${(item.genres || []).join(' ')}`) },
  { id: 'documentario', label: 'Documentários', subtitle: 'os mais vistos do gênero', match: item => /document[aá]rio|documentary/i.test(`${item.category} ${(item.genres || []).join(' ')}`) },
  { id: 'guerra', label: 'Guerra e história', subtitle: 'os mais vistos do gênero', match: item => /guerra|war|hist[oó]ria|history|faroeste|western/i.test(`${item.category} ${(item.genres || []).join(' ')}`) },
  { id: 'nacionais', label: 'Nacionais', subtitle: 'produções brasileiras', match: item => /nacional|nacionais|brasil|brazil/i.test(`${item.title} ${item.category} ${(item.genres || []).join(' ')}`) }
];

function buildCategoryBuckets(pool) {
  const buckets = [];
  VOD_CATEGORY_DEFS.forEach(def => {
    const matched = pool.filter(def.match);
    if (matched.length > 0) {
      buckets.push({ id: def.id, label: def.label, subtitle: def.subtitle, items: matched });
    }
  });

  const extraMap = new Map();
  pool.forEach(item => {
    (item.genres || [item.category]).forEach(g => {
      const cleanG = String(g || '').trim();
      if (!cleanG || /^(cat[aá]logo|geral|filmes|s[eé]ries)$/i.test(cleanG)) return;
      const alreadyCovered = buckets.some(b => normText(b.label).includes(normText(cleanG)) || normText(cleanG).includes(normText(b.label)));
      if (alreadyCovered) return;
      if (!extraMap.has(cleanG)) extraMap.set(cleanG, []);
      extraMap.get(cleanG).push(item);
    });
  });

  Array.from(extraMap.entries())
    .filter(([, list]) => list.length >= 6)
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, 8)
    .forEach(([genreName, list]) => {
      buckets.push({
        id: `dyn_${normText(genreName)}`,
        label: genreName,
        subtitle: 'os mais vistos do gênero',
        items: list
      });
    });

  return buckets;
}

function renderCategoryFoldersGrid(container, buckets, unitLabel) {
  if (!buckets.length) return;
  const sec = document.createElement('div');
  sec.className = 'category-folders-section';
  sec.innerHTML = `<div class="category-folders-grid"></div>`;
  const grid = sec.querySelector('.category-folders-grid');

  buckets.forEach(bucket => {
    const posters = bucket.items.filter(i => i.poster).slice(0, 4);
    const tilesHtml = [0, 1, 2, 3]
      .map(idx => {
        const p = posters[idx];
        return p
          ? `<img src="${p.poster}" alt="" loading="lazy" onerror="this.outerHTML='<div class=\'cf-tile-empty\'></div>'">`
          : `<div class="cf-tile-empty"></div>`;
      })
      .join('');

    const card = document.createElement('div');
    card.className = 'cat-folder-card';
    card.innerHTML = `
      <div class="cat-folder-collage">${tilesHtml}</div>
      <div class="cat-folder-gradient"></div>
      <div class="cat-folder-info">
        <div class="cat-folder-name">${bucket.label}</div>
        <div class="cat-folder-count">${bucket.items.length.toLocaleString('pt-BR')} ${unitLabel}</div>
      </div>
    `;
    card.onclick = () => {
      state.selectedCategory = { id: bucket.id, label: bucket.label, tab: state.tab };
      window.scrollTo({ top: 0, behavior: 'smooth' });
      renderVodView();
    };
    grid.appendChild(card);
  });

  container.appendChild(sec);
}

function renderVodView() {
  const container = document.getElementById('vodRows');
  container.innerHTML = '';

  const rawQ = state.search.trim();
  const hasQuery = normText(rawQ).length > 0;

  let basePool = state.vod.filter(isItemPlayable);
  if (hasQuery && Array.isArray(state.searchResultsVod)) {
    const merged = new Map();
    state.vod.forEach(item => {
      if (matchesSearch(`${item.title} ${item.category} ${(item.genres || []).join(' ')}`, rawQ)) {
        merged.set(`${item.type}:${item.title}`, item);
      }
    });
    state.searchResultsVod.forEach(item => {
      const k = `${item.type}:${item.title}`;
      const existing = merged.get(k);
      const itemHasStream = Boolean(item.url_dub || item.url_leg || (item.episodes && item.episodes.length));
      const existingHasStream = Boolean(existing && (existing.url_dub || existing.url_leg || (existing.episodes && existing.episodes.length)));
      if (!existing || (itemHasStream && !existingHasStream)) {
        merged.set(k, item);
      }
    });
    basePool = Array.from(merged.values()).filter(isItemPlayable);
  } else if (hasQuery) {
    basePool = state.vod.filter(i =>
      matchesSearch(`${i.title} ${i.category} ${(i.genres || []).join(' ')}`, rawQ)
    );
  }

  const isAnimeItem = i =>
    i.type === 'anime' || /\banime(s)?\b/i.test(`${i.title} ${i.category} ${(i.genres || []).join(' ')}`);

  let pool = basePool;
  if (state.tab === 'series') {
    pool = pool.filter(i => i.type === 'serie' && !isAnimeItem(i));
  } else if (state.tab === 'filmes') {
    pool = pool.filter(i => i.type === 'filme' && !isAnimeItem(i));
  } else if (state.tab === 'animes') {
    pool = pool.filter(isAnimeItem);
  } else if (state.tab === 'favoritos') {
    pool = pool.filter(i => isFav(i.id));
  }

  if (hasQuery) {
    if (!pool.length) {
      container.innerHTML = `<div style="padding: 36px 16px; color: var(--muted); font-size: 14px;">
        ${state.isSearchingServer ? `Buscando "${rawQ}" no catálogo completo...` : `Nenhum filme ou série encontrado para "${rawQ}".`}
      </div>`;
      return;
    }

    const label = state.tab === 'series' ? 'Séries encontradas' : state.tab === 'filmes' ? 'Filmes encontrados' : state.tab === 'animes' ? 'Animes encontrados' : 'Resultados encontrados';
    const sub = state.isSearchingServer ? 'buscando mais títulos...' : `${pool.length} títulos`;
    renderVodSearchGrid(container, label, sub, pool);
    return;
  }

  if (!pool.length && state.tab !== 'inicio') {
    container.innerHTML = `<div style="padding: 36px 16px; color: var(--muted); font-size: 14px;">
      ${state.tab === 'favoritos' ? 'Nenhum título favoritado ainda.' : 'Nenhum título encontrado nesta seção.'}
    </div>`;
    return;
  }

  if (state.tab === 'inicio') {
    renderContinueRow(container, state.continueWatching);
    if (state.recentWatched.length > 0) {
      renderVodRow(container, 'Assistidos recentemente', `histórico de ${state.user.displayName}`, state.recentWatched, false);
    }

    const filmes = pool.filter(i => i.type === 'filme');
    const series = pool.filter(i => i.type === 'serie');
    renderVodRow(container, 'Top 10 filmes da semana', 'em alta no mundo, dos que a lista tem', filmes, true);
    renderVodRow(container, 'Top 10 séries da semana', 'em alta no mundo, das que a lista tem', series.length ? series : filmes.slice(10), true);

    const byCat = {};
    pool.forEach(item => {
      const cat = item.category || 'Destaques';
      if (!byCat[cat]) byCat[cat] = [];
      if (byCat[cat].length < 20) byCat[cat].push(item);
    });
    Object.entries(byCat).slice(0, 6).forEach(([cat, list]) => {
      renderVodRow(container, cat, 'seleção do catálogo', list, false);
    });
  } else if (state.tab === 'series' || state.tab === 'filmes' || state.tab === 'animes') {
    const isSeries = state.tab === 'series';
    const isAnimes = state.tab === 'animes';
    const unitLabel = isAnimes ? 'animes' : (isSeries ? 'séries' : 'filmes');
    const prefixLabel = isAnimes ? 'Animes' : (isSeries ? 'Séries' : 'Filmes');
    const buckets = buildCategoryBuckets(pool);

    if (state.selectedCategory && state.selectedCategory.tab === state.tab) {
      const activeBucket = buckets.find(b => b.id === state.selectedCategory.id);
      const list = activeBucket ? activeBucket.items : pool;

      const bar = document.createElement('div');
      bar.className = 'folder-active-bar';
      bar.innerHTML = `
        <button type="button" class="folder-back-btn">← Todas as categorias</button>
        <span class="folder-active-meta">${list.length.toLocaleString('pt-BR')} ${unitLabel}</span>
      `;
      bar.querySelector('.folder-back-btn').onclick = () => {
        state.selectedCategory = null;
        renderVodView();
      };
      container.appendChild(bar);

      renderVodSearchGrid(container, state.selectedCategory.label, `${list.length.toLocaleString('pt-BR')} ${unitLabel}`, list);
      return;
    }

    const cwFiltered = state.continueWatching.filter(x =>
      isAnimes ? isAnimeItem(x) : (x.type === (isSeries ? 'serie' : 'filme') && !isAnimeItem(x))
    );
    renderContinueRow(container, cwFiltered);
    renderVodRow(container, `Top 10 ${unitLabel} da semana`, 'os mais assistidos da lista', pool, true);

    renderCategoryFoldersGrid(container, buckets, unitLabel);

    buckets.forEach(bucket => {
      renderVodRow(
        container,
        `${prefixLabel}: ${bucket.label}`,
        `${bucket.items.length.toLocaleString('pt-BR')} ${unitLabel} • ${bucket.subtitle}`,
        bucket.items,
        false
      );
    });
  } else {
    renderVodRow(container, `Favoritos de ${state.user.displayName}`, 'salvos no seu perfil', pool, false);
  }
}

function renderLiveTvView() {
  const listEl = document.getElementById('liveChannelsList');
  listEl.innerHTML = '';

  const rawQ = state.search.trim();
  const hasQuery = normText(rawQ).length > 0;
  const sourceChannels = (hasQuery && Array.isArray(state.searchResultsChannels))
    ? state.searchResultsChannels
    : state.channels;

  document.getElementById('countTodos').textContent = state.channels.length;
  document.getElementById('countFavCh').textContent = state.channels.filter(c => isFav(c.id)).length;

  let filtered = sourceChannels;
  if (state.liveFilter === 'favoritos') {
    filtered = filtered.filter(c => isFav(c.id));
  } else if (state.liveFilter === 'esportes') {
    filtered = filtered.filter(c => /esport|sportv|espn|premiere|combate|band sports|caze|tnt/i.test(c.group + ' ' + c.name));
  } else if (state.liveFilter === 'aberta') {
    filtered = filtered.filter(c => /aberta|globo|record|sbt|band|rede tv|cultura/i.test(c.group + ' ' + c.name));
  } else if (state.liveFilter === 'filmes') {
    filtered = filtered.filter(c => /filme|telecine|hbo|megapix|tnt|space|warner/i.test(c.group + ' ' + c.name));
  }

  if (hasQuery) {
    filtered = filtered.filter(c => matchesSearch(`${c.name} ${c.group} ${c.program}`, rawQ));
  }

  document.getElementById('liveChannelCountLabel').textContent = `${filtered.length} canais`;

  filtered.slice(0, 250).forEach(ch => {
    const row = document.createElement('div');
    row.className = 'epg-row';
    const initials = ch.name.slice(0, 4).toUpperCase();
    const logoHtml = ch.logo
      ? `<img src="${ch.logo}" alt="${ch.name}" loading="lazy" onerror="this.outerHTML='<span class=\'epg-logo-initials\'>${initials}</span>'">`
      : `<span class="epg-logo-initials">${initials}</span>`;

    row.innerHTML = `
      <div class="epg-logo-box">${logoHtml}</div>
      <div class="epg-info">
        <div class="epg-channel-name">${ch.name}</div>
        <div class="epg-prog-line">
          <span class="epg-prog-title">${ch.program}</span>
          <span class="epg-prog-time">${ch.programEnd}</span>
        </div>
        <div class="epg-bar-track">
          <div class="epg-bar-fill" style="width: ${ch.progress || 40}%"></div>
        </div>
      </div>
    `;
    row.onclick = () => openChannelPlayer(ch);
    listEl.appendChild(row);
  });
}

function renderSportsView() {
  const rawQ = state.search.trim();
  const filterFn = ev => {
    const matchSport = state.sportFilter === 'Tudo' || ev.sport === state.sportFilter;
    const matchQuery = matchesSearch(`${ev.home.name} ${ev.away.name} ${ev.league}`, rawQ);
    return matchSport && matchQuery;
  };

  const allSports = [...state.liveEvents, ...state.upcomingEvents];
  document.getElementById('sportCountAll').textContent = allSports.length;
  document.getElementById('sportCountFut').textContent = allSports.filter(e => e.sport === 'Futebol').length;
  document.getElementById('sportCountBas').textContent = allSports.filter(e => e.sport === 'Basquete').length;

  const liveFiltered = state.liveEvents.filter(filterFn);
  const upFiltered = state.upcomingEvents.filter(filterFn);

  document.getElementById('liveEventsCount').textContent = `${liveFiltered.length} eventos`;
  document.getElementById('upcomingEventsCount').textContent = `${upFiltered.length} eventos`;

  const carousel = document.getElementById('liveEventsCarousel');
  carousel.innerHTML = '';

  if (!liveFiltered.length) {
    carousel.innerHTML = `<div style="color: var(--muted); font-size: 13px; padding: 12px 0;">Nenhum evento ao vivo neste filtro agora.</div>`;
  } else {
    liveFiltered.forEach(ev => {
      const card = document.createElement('div');
      card.className = 'sport-live-card';
      const primaryCh = ev.channels[0] || { name: 'SporTV', url: '' };
      const homeCrest = ev.home.logo
        ? `<img class="slc-crest" src="${ev.home.logo}" alt="${ev.home.abbr}">`
        : `<div class="slc-crest-shield">${ev.home.abbr}</div>`;
      const awayCrest = ev.away.logo
        ? `<img class="slc-crest" src="${ev.away.logo}" alt="${ev.away.abbr}">`
        : `<div class="slc-crest-shield">${ev.away.abbr}</div>`;

      card.innerHTML = `
        <div class="slc-top">
          <span class="slc-league">${ev.league}</span>
          <span class="slc-live-badge">• Ao vivo</span>
        </div>
        <div class="slc-teams">
          <div class="slc-team">
            ${homeCrest}
            <span class="slc-team-name">${ev.home.name}</span>
          </div>
          <span class="slc-score">${ev.home.score} x ${ev.away.score}</span>
          <div class="slc-team">
            ${awayCrest}
            <span class="slc-team-name">${ev.away.name}</span>
          </div>
        </div>
        <div class="slc-progress"><div class="slc-progress-fill" style="width: ${ev.progress}%"></div></div>
        <div class="slc-footer">
          <button class="channel-tag-btn">📺 ${primaryCh.name}</button>
          <span class="slc-clock">${ev.clock || 'Ao vivo'}</span>
        </div>
      `;
      card.onclick = () => playSportsBroadcast(ev, primaryCh);
      carousel.appendChild(card);
    });
  }

  const upList = document.getElementById('upcomingEventsList');
  upList.innerHTML = '';
  upFiltered.forEach(ev => {
    const primaryCh = ev.channels[0] || { name: 'SporTV', url: '' };
    const row = document.createElement('div');
    row.className = 'upcoming-card';
    row.innerHTML = `
      <div class="up-left">
        <span class="up-hour">${ev.time}</span>
        <div style="min-width:0">
          <div class="up-teams">${ev.home.name} x ${ev.away.name}</div>
          <div class="up-league">${ev.league}</div>
        </div>
      </div>
      <button class="channel-tag-btn">📺 ${primaryCh.name}</button>
    `;
    row.onclick = () => playSportsBroadcast(ev, primaryCh);
    upList.appendChild(row);
  });
}

function playSportsBroadcast(ev, broadcast) {
  if (broadcast && broadcast.url) {
    closeVodDetails();
    state.currentMedia = { id: ev.id, title: `${ev.home.name} x ${ev.away.name}`, type: 'canal' };
    updateChannelDetailUI(state.currentMedia);
    startStream({
      id: ev.id,
      title: `${ev.home.name} x ${ev.away.name}`,
      subtitle: `${ev.league} • ${broadcast.channelName || broadcast.name}`,
      url: broadcast.url
    }, false);
  } else {
    showToast(`Buscando ${broadcast.name} na aba Ao vivo...`);
    state.search = broadcast.name;
    document.getElementById('globalSearch').value = broadcast.name;
    document.getElementById('clearSearchBtn').classList.remove('hidden');
    switchTab('aovivo');
  }
}

function parseEpisodeMeta(ep, idx) {
  const m = String(ep.code || '').match(/T(\d+)E(\d+)/i);
  const season = m ? parseInt(m[1], 10) : 1;
  const episode = m ? parseInt(m[2], 10) : idx + 1;
  return {
    ...ep,
    season,
    episode,
    code: ep.code || `T${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`
  };
}

function openChannelPlayer(ch) {
  closeVodDetails();
  const dock = document.getElementById('playerOverlay');
  const videoBox = document.getElementById('videoBoxWrap');
  if (dock && videoBox && videoBox.parentElement !== dock) {
    dock.insertBefore(videoBox, dock.firstChild);
  }

  state.pendingResumeTime = 0;
  state.currentEpisode = null;
  state.currentMedia = { ...ch, type: 'canal', cleanTitle: ch.name, year: 'Ao Vivo', poster: ch.logo || '' };
  document.getElementById('playerAudioSwitch').classList.add('hidden');
  document.getElementById('episodesSection').classList.add('hidden');
  updateChannelDetailUI(state.currentMedia);
  recordRecentWatched(state.currentMedia);
  window.scrollTo({ top: 0, behavior: 'smooth' });
  startStream({
    id: ch.id,
    title: ch.name,
    subtitle: ch.program || 'TV Ao Vivo',
    url: ch.url
  }, false);
}

function startStream({ id, title, subtitle, url, altUrls = [] }, isEmbeddedInDetail = false) {
  state.currentUrl = url;
  state.altUrls = Array.isArray(altUrls) ? altUrls : [];
  state.altIndex = Math.max(0, state.altUrls.indexOf(url));
  const overlay = document.getElementById('playerOverlay');
  const video = document.getElementById('videoPlayer');
  const statusBanner = document.getElementById('playerStatusBanner');

  const isLiveChannel = !isEmbeddedInDetail && state.currentMedia && state.currentMedia.type === 'canal';
  document.getElementById('hudLiveProgressRow').classList.toggle('hidden', !isLiveChannel);
  document.getElementById('hudVodSeekRow').classList.toggle('hidden', isLiveChannel);
  document.getElementById('hudLivePill').classList.toggle('hidden', !isLiveChannel);
  const hudGuideBtn = document.getElementById('hudGuideBtn');
  if (hudGuideBtn) hudGuideBtn.classList.toggle('hidden', !isLiveChannel);

  document.getElementById('hudChannelTitle').textContent = title;
  document.getElementById('hudChannelGroup').textContent = subtitle;

  if (!isEmbeddedInDetail) {
    document.getElementById('playerTitle').textContent = title;
    document.getElementById('playerSubtitle').textContent = subtitle;
    const favBtn = document.getElementById('playerFavBtn');
    favBtn.textContent = isFav(id) ? '♥' : '♡';
    favBtn.classList.toggle('is-fav', isFav(id));
    overlay.classList.remove('hidden');
  } else {
    overlay.classList.add('hidden');
  }

  if (state.hls) {
    state.hls.destroy();
    state.hls = null;
  }

  // Abre player embed da RedeflixAPI via iframe
  if (isEmbedPlayerUrl(url)) {
    statusBanner.classList.add('hidden');
    setEmbedIframeUrl(url);
    return;
  }

  // Limpa iframe e usa player nativo/HLS para Saimo e streams diretos
  setEmbedIframeUrl(null);
  showPlayerHud(true);
  statusBanner.classList.remove('hidden');
  statusBanner.textContent = 'Conectando ao stream...';

  const applyResumeSeek = () => {
    if (state.pendingResumeTime > 5 && isFinite(video.duration) && state.pendingResumeTime < video.duration - 10) {
      try {
        video.currentTime = state.pendingResumeTime;
        showToast(`Retomando de ${formatSeconds(state.pendingResumeTime)}`);
      } catch (_) {}
    }
    state.pendingResumeTime = 0;
  };

  video.onloadedmetadata = applyResumeSeek;

  if (video.canPlayType('application/vnd.apple.mpegurl')) {
    video.src = url;
    video.play().catch(() => {});
    statusBanner.classList.add('hidden');
  } else if (window.Hls && Hls.isSupported() && url.includes('.m3u8')) {
    const hls = new Hls({ enableWorker: true });
    hls.loadSource(url);
    hls.attachMedia(video);
    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      statusBanner.classList.add('hidden');
      video.play().catch(() => {});
    });
    hls.on(Hls.Events.ERROR, (_, data) => {
      if (data.fatal) {
        statusBanner.textContent = 'Falha ao carregar o stream (bloqueio HTTP/HTTPS ou canal offline).';
      }
    });
    state.hls = hls;
  } else {
    video.onerror = () => {
      const nextIdx = state.altIndex + 1;
      if (state.altUrls && nextIdx < state.altUrls.length) {
        state.altIndex = nextIdx;
        const nextUrl = state.altUrls[nextIdx];
        state.currentUrl = nextUrl;
        if (isEmbedPlayerUrl(nextUrl)) {
          statusBanner.classList.add('hidden');
          setEmbedIframeUrl(nextUrl);
          return;
        }
        statusBanner.classList.remove('hidden');
        statusBanner.textContent = `Tentando servidor alternativo (${nextIdx + 1}/${state.altUrls.length})...`;
        video.src = nextUrl;
        video.play().catch(() => {});
      } else {
        statusBanner.classList.remove('hidden');
        statusBanner.textContent = 'Não foi possível reproduzir este link no navegador (tente Copiar Link para VLC/Outplayer).';
      }
    };
    video.onloadeddata = () => {
      statusBanner.classList.add('hidden');
    };
    video.src = url;
    video.play().catch(() => {});
    statusBanner.classList.add('hidden');
  }
}

(function bindProgressTracker() {
  const video = document.getElementById('videoPlayer');
  if (!video) return;
  let lastSavedSec = 0;

  video.addEventListener('play', () => {
    const btn = document.getElementById('hudCenterPlayBtn');
    if (btn) btn.textContent = '❚❚';
    showPlayerHud(true);
  });
  video.addEventListener('pause', () => {
    const btn = document.getElementById('hudCenterPlayBtn');
    if (btn) btn.textContent = '▶';
    showPlayerHud(false);
    savePlaybackProgress(video.currentTime, video.duration);
  });
  video.addEventListener('timeupdate', () => {
    const cur = Math.floor(video.currentTime || 0);
    if (isFinite(video.duration) && video.duration > 0) {
      const r = document.getElementById('hudVodRange');
      const cEl = document.getElementById('hudVodCurTime');
      const dEl = document.getElementById('hudVodDurTime');
      if (r) r.value = Math.round((video.currentTime / video.duration) * 100);
      if (cEl) cEl.textContent = formatSeconds(video.currentTime);
      if (dEl) dEl.textContent = formatSeconds(video.duration);
    }
    if (Math.abs(cur - lastSavedSec) >= 5) {
      lastSavedSec = cur;
      savePlaybackProgress(video.currentTime, video.duration);
    }
  });
})();

function closePlayer() {
  setEmbedIframeUrl(null);
  const video = document.getElementById('videoPlayer');
  savePlaybackProgress(video.currentTime, video.duration);

  if (document.pictureInPictureElement) {
    document.exitPictureInPicture().catch(() => {});
  }
  if (video && video.webkitPresentationMode === 'picture-in-picture') {
    video.webkitSetPresentationMode('inline');
  }
  video.pause();
  video.removeAttribute('src');
  if (state.hls) {
    state.hls.destroy();
    state.hls = null;
  }
  document.getElementById('playerOverlay').classList.add('hidden');
  renderCurrentTab();
}

function promptDirectUrl() {
  const u = prompt('Cole a URL direta do canal ou filme (.m3u8 / .mp4):');
  if (u && u.trim().startsWith('http')) {
    closeVodDetails();
    state.currentMedia = { id: 'direct', title: 'Transmissão Direta', type: 'canal' };
    updateChannelDetailUI(state.currentMedia);
    startStream({
      id: 'direct',
      title: 'Transmissão Direta',
      subtitle: 'Link personalizado',
      url: u.trim()
    }, false);
  }
}

function togglePictureInPicture() {
  const video = document.getElementById('videoPlayer');
  if (!video) return;

  if (typeof video.webkitSupportsPresentationMode === 'function' && video.webkitSupportsPresentationMode('picture-in-picture')) {
    const nextMode = video.webkitPresentationMode === 'picture-in-picture' ? 'inline' : 'picture-in-picture';
    video.webkitSetPresentationMode(nextMode);
    return;
  }

  if (document.pictureInPictureEnabled && !video.disablePictureInPicture) {
    if (document.pictureInPictureElement) {
      document.exitPictureInPicture().catch(() => {});
    } else {
      video.requestPictureInPicture().catch(() => {
        showToast('Inicie a reprodução do vídeo antes de ativar o Picture-in-Picture.');
      });
    }
    return;
  }

  showToast('Seu navegador não suporta Picture-in-Picture neste vídeo.');
}

(function bindPipListeners() {
  const video = document.getElementById('videoPlayer');
  if (!video) return;
  const syncPipState = active => {
    const btn = document.getElementById('playerPipBtn');
    if (btn) btn.classList.toggle('active', Boolean(active));
  };
  video.addEventListener('enterpictureinpicture', () => syncPipState(true));
  video.addEventListener('leavepictureinpicture', () => syncPipState(false));
  video.addEventListener('webkitpresentationmodechanged', () => {
    syncPipState(video.webkitPresentationMode === 'picture-in-picture');
  });
})();

function openCastModal() {
  document.getElementById('castModal').classList.remove('hidden');
}

function closeCastModal() {
  document.getElementById('castModal').classList.add('hidden');
}

function triggerAirPlay() {
  const video = document.getElementById('videoPlayer');
  if (video && typeof video.webkitShowPlaybackTargetPicker === 'function') {
    video.webkitShowPlaybackTargetPicker();
  } else {
    showToast('Use o botão AirPlay na barra do player ou na Central de Controle do iPhone.');
  }
}

function copyCurrentStream() {
  if (!state.currentUrl) {
    showToast('Abra um canal ou filme primeiro para copiar o link.');
    return;
  }
  navigator.clipboard.writeText(state.currentUrl).then(() => {
    showToast('Link do stream copiado!');
    closeCastModal();
  });
}

async function loadAllData(force = false) {
  try {
    const [catRes, jogRes] = await Promise.all([
      fetch('/api/catalog'),
      fetch('/api/jogos')
    ]);
    if (catRes.ok) {
      const cat = await catRes.json();
      const baseItems = cat.items || [];
      const extraSeries = cat.series || [];
      const extraAnimes = cat.animes || [];
      const seenKeys = new Set(baseItems.map(x => `${x.type}:${x.title}`));
      extraSeries.forEach(s => { if (!seenKeys.has(`${s.type}:${s.title}`)) baseItems.push(s); });
      extraAnimes.forEach(a => {
        const animeObj = { ...a, type: 'anime' };
        if (!seenKeys.has(`anime:${animeObj.title}`)) {
          seenKeys.add(`anime:${animeObj.title}`);
          baseItems.push(animeObj);
        }
      });
      state.vod = baseItems;
      state.channels = cat.channels || [];
      state.dataLoaded = true;
    }
    if (jogRes.ok) {
      const jog = await jogRes.json();
      state.liveEvents = jog.live || [];
      state.upcomingEvents = jog.upcoming || [];
    }
    if (force) showToast('Guia e jogos atualizados!');
    renderCurrentTab();
  } catch (e) {
    showToast('Erro ao carregar catálogo.');
  }
}

let _searchTimer = null;
let _searchController = null;

function clearGlobalSearch() {
  const input = document.getElementById('globalSearch');
  input.value = '';
  state.search = '';
  state.searchResultsVod = null;
  state.searchResultsChannels = null;
  state.isSearchingServer = false;
  document.getElementById('clearSearchBtn').classList.add('hidden');
  renderCurrentTab();
}

function handleSearchInput(val, saveHistoryImmediate = false) {
  if (state.detailItem) {
    closeVodDetails();
  }
  state.search = val;
  const trimmed = val.trim();
  const clearBtn = document.getElementById('clearSearchBtn');
  if (clearBtn) clearBtn.classList.toggle('hidden', trimmed.length === 0);

  clearTimeout(_searchTimer);
  if (_searchController) {
    _searchController.abort();
    _searchController = null;
  }

  if (!trimmed) {
    state.searchResultsVod = null;
    state.searchResultsChannels = null;
    state.isSearchingServer = false;
    renderCurrentTab();
    return;
  }

  if (saveHistoryImmediate) {
    recordSearchQuery(trimmed);
  }

  state.isSearchingServer = true;
  renderCurrentTab();

  _searchTimer = setTimeout(async () => {
    try {
      _searchController = new AbortController();
      const resp = await fetch(`/api/catalog?q=${encodeURIComponent(trimmed)}`, {
        signal: _searchController.signal
      });
      if (resp.ok) {
        const data = await resp.json();
        if (state.search.trim() === trimmed) {
          state.searchResultsVod = data.items || [];
          state.searchResultsChannels = data.channels || [];
          state.isSearchingServer = false;
          recordSearchQuery(trimmed);
          renderCurrentTab();
        }
      }
    } catch (err) {
      if (err.name !== 'AbortError') {
        state.isSearchingServer = false;
        renderCurrentTab();
      }
    }
  }, 380);
}

const searchEl = document.getElementById('globalSearch');
searchEl.addEventListener('input', e => handleSearchInput(e.target.value, false));
searchEl.addEventListener('search', e => handleSearchInput(e.target.value, true));
searchEl.addEventListener('keydown', e => {
  if (e.key === 'Enter') {
    e.preventDefault();
    handleSearchInput(e.target.value, true);
    searchEl.blur();
  }
});

document.querySelectorAll('#liveFilterPills .filter-pill').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#liveFilterPills .filter-pill').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    state.liveFilter = btn.dataset.filter;
    renderLiveTvView();
  });
});

document.querySelectorAll('#sportFilterPills .filter-pill').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#sportFilterPills .filter-pill').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    state.sportFilter = btn.dataset.sport;
    renderSportsView();
  });
});

initAuth();

/* =========================================================
   CONTROLES DE HUD DO PLAYER & EPG
   ========================================================= */
let _hudHideTimer = null;

function showPlayerHud(autoHide = true) {
  const hud = document.getElementById('playerHudOverlay');
  if (!hud) return;
  hud.classList.remove('hud-hidden');
  clearTimeout(_hudHideTimer);
  const video = document.getElementById('videoPlayer');
  if (autoHide && video && !video.paused) {
    _hudHideTimer = setTimeout(() => {
      hud.classList.add('hud-hidden');
    }, 3600);
  }
}

function togglePlayerHud() {
  const hud = document.getElementById('playerHudOverlay');
  if (!hud) return;
  if (hud.classList.contains('hud-hidden')) {
    showPlayerHud(true);
  } else {
    hud.classList.add('hud-hidden');
  }
}

function togglePlayPauseVideo() {
  const video = document.getElementById('videoPlayer');
  const btn = document.getElementById('hudCenterPlayBtn');
  if (!video) return;
  if (video.paused) {
    video.play().catch(() => {});
    if (btn) btn.textContent = '❚❚';
    showPlayerHud(true);
  } else {
    video.pause();
    if (btn) btn.textContent = '▶';
    showPlayerHud(false);
  }
}

function toggleMuteVideo() {
  const video = document.getElementById('videoPlayer');
  const btn = document.getElementById('hudMuteBtn');
  if (!video) return;
  video.muted = !video.muted;
  if (btn) btn.textContent = video.muted ? '🔇' : '🔊';
  showPlayerHud(true);
}

function seekVodBySlider(pctVal) {
  const video = document.getElementById('videoPlayer');
  if (!video || !isFinite(video.duration)) return;
  video.currentTime = (Number(pctVal) / 100) * video.duration;
}

function toggleFullPlayerMode() {
  if (state.isDetailPlaying) {
    toggleNativeFullscreen();
    return;
  }
  const dock = document.getElementById('playerOverlay');
  if (!dock) return;
  dock.classList.toggle('expanded-full');
}

function toggleNativeFullscreen() {
  const video = document.getElementById('videoPlayer');
  const wrap = document.getElementById('videoBoxWrap');
  if (!video) return;
  if (video.webkitEnterFullscreen) {
    video.webkitEnterFullscreen();
    return;
  }
  if (!document.fullscreenElement && wrap && wrap.requestFullscreen) {
    wrap.requestFullscreen().catch(() => {});
  } else if (document.fullscreenElement && document.exitFullscreen) {
    document.exitFullscreen().catch(() => {});
  }
}

function renderChannelQualities(ch) {
  const row = document.getElementById('channelQualityPills');
  if (!row) return;
  row.innerHTML = '';
  const list = Array.isArray(ch.qualities) ? ch.qualities : [];
  if (!list.length) return;

  list.forEach(q => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `q-pill-btn ${q.url === state.currentUrl ? 'active' : ''}`;
    btn.textContent = q.label;
    btn.onclick = () => {
      ch.activeQuality = q.label;
      ch.name = q.name || ch.name;
      updateChannelDetailUI(ch);
      startStream({
        id: ch.id,
        title: q.name || ch.name,
        subtitle: `${ch.group} • ${q.label}`,
        url: q.url
      }, false);
      renderChannelQualities(ch);
    };
    row.appendChild(btn);
  });
}

function updateChannelDetailUI(ch) {
  const isLiveChannel = ch && ch.type === 'canal';
  const liveBadge = document.getElementById('cdcLiveBadge');
  const epgNowRow = document.getElementById('cdcEpgNowRow');
  const epgNextRow = document.getElementById('cdcEpgNextRow');
  const qRow = document.getElementById('channelQualityPills');
  const guideBtn = document.getElementById('cdcGuideBtn');
  const hudLiveRow = document.getElementById('hudLiveProgressRow');
  const hudVodRow = document.getElementById('hudVodSeekRow');
  const hudLivePill = document.getElementById('hudLivePill');
  const logoBox = document.getElementById('cdcLogoBox');

  if (liveBadge) liveBadge.classList.toggle('hidden', !isLiveChannel);
  if (epgNowRow) epgNowRow.classList.toggle('hidden', !isLiveChannel);
  if (epgNextRow) epgNextRow.classList.toggle('hidden', !isLiveChannel);
  if (qRow) qRow.classList.toggle('hidden', !isLiveChannel);
  if (guideBtn) guideBtn.classList.toggle('hidden', !isLiveChannel);
  if (hudLiveRow) hudLiveRow.classList.toggle('hidden', !isLiveChannel);
  if (hudVodRow) hudVodRow.classList.toggle('hidden', isLiveChannel);
  if (hudLivePill) hudLivePill.classList.toggle('hidden', !isLiveChannel);

  const initials = (ch.baseName || ch.name || ch.title || 'TV').slice(0, 4).toUpperCase();
  if (logoBox) {
    logoBox.innerHTML = ch.logo || ch.poster
      ? `<img src="${ch.logo || ch.poster}" alt="" onerror="this.outerHTML='<span class=\'epg-logo-initials\'>${initials}</span>'">`
      : `<span class="epg-logo-initials">${initials}</span>`;
  }

  const displayName = ch.name || ch.title || 'Canal';
  const groupText = `♦ ${ch.group || ch.category || 'TV Ao Vivo'}`;
  document.getElementById('hudChannelTitle').textContent = displayName;
  document.getElementById('hudChannelGroup').textContent = groupText;
  document.getElementById('playerTitle').textContent = displayName;
  document.getElementById('playerSubtitle').textContent = groupText;

  if (isLiveChannel) {
    const progName = ch.program || 'Programação ao vivo';
    const hoursLabel = ch.programStart && ch.programEnd ? `${ch.programStart} - ${ch.programEnd.replace('até ', '')}` : (ch.programEnd || '');
    const pct = ch.progress || 45;

    document.getElementById('hudProgTitle').textContent = progName;
    document.getElementById('hudProgHours').textContent = hoursLabel;
    document.getElementById('hudProgFill').style.width = `${pct}%`;

    document.getElementById('cdcNowHour').textContent = ch.programStart || 'Agora';
    document.getElementById('cdcNowTitle').textContent = progName;
    document.getElementById('cdcMiniFill').style.width = `${pct}%`;

    if (ch.nextProgram) {
      document.getElementById('cdcNextHour').textContent = ch.nextProgramStart || 'A seguir';
      document.getElementById('cdcNextTitle').textContent = `A seguir: ${ch.nextProgram}`;
    } else {
      document.getElementById('cdcNextHour').textContent = '';
      document.getElementById('cdcNextTitle').textContent = 'A seguir: Programação normal';
    }
    renderChannelQualities(ch);
  }
}

function openEpgGuideModal(channelOverride = null) {
  const targetCh = channelOverride || (state.currentMedia && state.currentMedia.type === 'canal' ? state.currentMedia : null);
  const modal = document.getElementById('epgGuideModal');
  const titleEl = document.getElementById('epgModalTitle');
  const subEl = document.getElementById('epgModalSub');
  const listEl = document.getElementById('epgGuideList');
  if (!modal || !listEl) return;

  listEl.innerHTML = '';

  if (targetCh && Array.isArray(targetCh.schedule) && targetCh.schedule.length > 0) {
    titleEl.textContent = targetCh.name || targetCh.baseName;
    subEl.textContent = `${targetCh.group || 'Programação'} • Grade de hoje`;
    targetCh.schedule.forEach(item => {
      const row = document.createElement('div');
      row.className = `epg-guide-item ${item.isNow ? 'is-now' : ''}`;
      row.innerHTML = `
        <span class="epg-gi-time">${item.startStr}${item.stopStr ? ` - ${item.stopStr}` : ''}</span>
        <span class="epg-gi-title">${item.title}</span>
        ${item.isNow ? '<span class="epg-gi-now-tag">AGORA</span>' : ''}
      `;
      listEl.appendChild(row);
    });
  } else {
    titleEl.textContent = targetCh ? (targetCh.name || 'Guia de Programação') : 'Guia de Programação Ao Vivo';
    subEl.textContent = 'Programação atual nos canais';
    const sample = state.channels.slice(0, 40);
    sample.forEach(ch => {
      const row = document.createElement('div');
      row.className = 'epg-guide-item';
      row.style.cursor = 'pointer';
      row.innerHTML = `
        <span class="epg-gi-time">${ch.baseName || ch.name}</span>
        <span class="epg-gi-title">${ch.program || 'Ao vivo'} ${ch.nextProgram ? `• A seguir: ${ch.nextProgram}` : ''}</span>
      `;
      row.onclick = () => {
        closeEpgGuideModal();
        openChannelPlayer(ch);
      };
      listEl.appendChild(row);
    });
  }

  modal.classList.remove('hidden');
}

function closeEpgGuideModal() {
  const modal = document.getElementById('epgGuideModal');
  if (modal) modal.classList.add('hidden');
}
