let state = {
  user: null,
  token: localStorage.getItem('tvcampao_token') || '',
  tab: 'inicio',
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
  dataLoaded: false
};

const TAB_TITLES = {
  inicio: 'TvCampão',
  series: 'Séries',
  filmes: 'Filmes',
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

    // Se a nuvem tem dados mais recentes ou o aparelho local está vazio, aplica os dados da nuvem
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
      // Se este aparelho tem progresso mais recente que ainda não subiu, envia para a nuvem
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
  btn.textContent = isFav(state.currentMedia.id) ? '♥' : '♡';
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

  // Se terminou (>= 95%), remove de "Continuar assistindo"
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
  state.pendingResumeTime = cwEntry.currentTime || 0;
  state.audioMode = cwEntry.audioMode || 'dub';

  if (fullItem.episodes && fullItem.episodes.length > 0 && cwEntry.season && cwEntry.episode) {
    const parsedEps = fullItem.episodes.map((ep, idx) => parseEpisodeMeta(ep, idx));
    const targetEp = parsedEps.find(e => e.season === cwEntry.season && e.episode === cwEntry.episode) || parsedEps[0];
    state.currentMedia = fullItem;
    state.selectedSeason = targetEp.season;
    playSeriesEpisode(fullItem, targetEp, true);
    return;
  }

  openMediaPlayer(fullItem, true);
}

function switchTab(tab) {
  state.tab = tab;
  document.getElementById('headerTitle').textContent = TAB_TITLES[tab] || 'TvCampão';

  document.querySelectorAll('.b-tab').forEach(b => {
    b.classList.toggle('active', b.dataset.tab === tab);
  });
  document.querySelectorAll('.d-nav-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.tab === tab);
  });

  document.getElementById('vodView').classList.toggle('hidden', !['inicio', 'series', 'filmes', 'favoritos'].includes(tab));
  document.getElementById('liveTvView').classList.toggle('hidden', tab !== 'aovivo');
  document.getElementById('sportsView').classList.toggle('hidden', tab !== 'esportes');

  window.scrollTo({ top: 0, behavior: 'smooth' });
  renderCurrentTab();
}

function renderCurrentTab() {
  if (!state.user) return;
  if (['inicio', 'series', 'filmes', 'favoritos'].includes(state.tab)) {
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
    wrap.onclick = () => openMediaPlayer(item);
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
      openMediaPlayer(full);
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

  let pool = basePool;
  if (state.tab === 'series') {
    pool = pool.filter(i => i.type === 'serie');
  } else if (state.tab === 'filmes') {
    pool = pool.filter(i => i.type === 'filme');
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

    const label = state.tab === 'series' ? 'Séries encontradas' : state.tab === 'filmes' ? 'Filmes encontrados' : 'Resultados encontrados';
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
  } else if (state.tab === 'series') {
    const cwSeries = state.continueWatching.filter(x => x.type === 'serie');
    renderContinueRow(container, cwSeries);
    renderVodRow(container, 'Top 10 séries da semana', 'em alta na lista', pool, true);
    renderVodRow(container, 'Séries novas', 'as últimas que entraram na lista', pool.slice(10), false);
  } else if (state.tab === 'filmes') {
    const cwFilmes = state.continueWatching.filter(x => x.type === 'filme');
    renderContinueRow(container, cwFilmes);
    renderVodRow(container, 'Top 10 filmes da semana', 'em alta no catálogo', pool, true);
    renderVodRow(container, 'Adicionados recentemente', 'filmes disponíveis', pool.slice(10), false);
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
    state.currentMedia = { id: ev.id, title: `${ev.home.name} x ${ev.away.name}`, type: 'canal' };
    startStream({
      id: ev.id,
      title: `${ev.home.name} x ${ev.away.name}`,
      subtitle: `${ev.league} • ${broadcast.channelName || broadcast.name}`,
      url: broadcast.url
    });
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

function updateAudioButtonsForSource(srcObj) {
  const switchRow = document.getElementById('playerAudioSwitch');
  if (!srcObj) {
    switchRow.classList.add('hidden');
    return;
  }
  const hasDub = Boolean(srcObj.url_dub || (srcObj.url && !srcObj.url_leg));
  const hasLeg = Boolean(srcObj.url_leg);
  switchRow.classList.toggle('hidden', !(hasDub && hasLeg));

  if (!hasDub && hasLeg) state.audioMode = 'leg';
  if (hasDub && !hasLeg) state.audioMode = 'dub';

  document.getElementById('btnDub').classList.toggle('active', state.audioMode === 'dub');
  document.getElementById('btnLeg').classList.toggle('active', state.audioMode === 'leg');
}

function playSeriesEpisode(item, epMeta, keepResume = false) {
  if (!keepResume) state.pendingResumeTime = 0;
  state.currentEpisode = epMeta;
  state.selectedSeason = epMeta.season;
  updateAudioButtonsForSource(epMeta);

  const chosenUrl =
    state.audioMode === 'leg'
      ? (epMeta.url_leg || epMeta.url_dub || epMeta.url)
      : (epMeta.url_dub || epMeta.url || epMeta.url_leg);

  recordRecentWatched(item);
  renderSeasonSelector(item);
  startStream({
    id: item.id,
    title: `${item.cleanTitle} — T${String(epMeta.season).padStart(2, '0')}E${String(epMeta.episode).padStart(2, '0')}`,
    subtitle: `Temporada ${epMeta.season} • Episódio ${epMeta.episode} (${state.audioMode === 'leg' ? 'Legendado' : 'Dublado'})`,
    url: chosenUrl,
    altUrls: epMeta.alt_urls || []
  });
}

function renderSeasonSelector(item) {
  const epSec = document.getElementById('episodesSection');
  const seasonTabs = document.getElementById('seasonTabs');
  const epList = document.getElementById('episodesGrid');
  const countLabel = document.getElementById('seasonTotalLabel');

  const rawEps = item.episodes || [];
  if (!rawEps.length) {
    epSec.classList.add('hidden');
    return;
  }

  epSec.classList.remove('hidden');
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
  if (countLabel) {
    countLabel.textContent = `${seasonNumbers.length} ${seasonNumbers.length === 1 ? 'temporada' : 'temporadas'} • ${currentSeasonEps.length} eps`;
  }

  seasonTabs.innerHTML = '';
  seasonNumbers.forEach(sNum => {
    const btn = document.createElement('button');
    btn.className = `season-tab-btn ${sNum === state.selectedSeason ? 'active' : ''}`;
    btn.textContent = `Temporada ${sNum}`;
    btn.onclick = () => {
      state.selectedSeason = sNum;
      renderSeasonSelector(item);
    };
    seasonTabs.appendChild(btn);
  });

  epList.innerHTML = '';
  currentSeasonEps.forEach(ep => {
    const isPlaying =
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
          <span>Temp. ${ep.season} • ${ep.code}</span>
          ${tags.map(t => `<span class="ep-audio-tag">${t}</span>`).join('')}
        </div>
      </div>
      <div class="ep-play-icon">${isPlaying ? '❚❚' : '▶'}</div>
    `;
    row.onclick = () => playSeriesEpisode(item, ep, false);
    epList.appendChild(row);
  });
}

function openMediaPlayer(item, keepResume = false) {
  let targetItem = item;
  let streamUrl = targetItem.url_dub || targetItem.url_leg || (targetItem.episodes && targetItem.episodes[0] && targetItem.episodes[0].url) || '';

  if (!streamUrl) {
    const cleanKey = normText(targetItem.cleanTitle || targetItem.title);
    const fallbackMatch = state.vod.find(x =>
      x !== targetItem &&
      normText(x.cleanTitle || x.title) === cleanKey &&
      Boolean(x.url_dub || x.url_leg || (x.episodes && x.episodes.length))
    );
    if (fallbackMatch) {
      targetItem = fallbackMatch;
      streamUrl = targetItem.url_dub || targetItem.url_leg || (targetItem.episodes && targetItem.episodes[0] && targetItem.episodes[0].url) || '';
    }
  }

  if (!streamUrl) {
    showToast('Este título está no fichas.txt, mas não possui link ativo nas listas da pasta vod/.');
    return;
  }

  if (!keepResume) {
    const savedProgress = state.continueWatching.find(x => String(x.id) === String(targetItem.id));
    if (savedProgress) {
      resumeFromContinueWatching(savedProgress);
      return;
    }
    state.pendingResumeTime = 0;
    state.audioMode = 'dub';
  }

  state.currentMedia = targetItem;

  if (targetItem.episodes && targetItem.episodes.length > 0) {
    const firstEp = parseEpisodeMeta(targetItem.episodes[0], 0);
    state.selectedSeason = firstEp.season;
    playSeriesEpisode(targetItem, firstEp, keepResume);
    return;
  }

  state.currentEpisode = null;
  document.getElementById('episodesSection').classList.add('hidden');
  updateAudioButtonsForSource(targetItem);
  recordRecentWatched(targetItem);

  const chosenUrl = state.audioMode === 'leg'
    ? (targetItem.url_leg || targetItem.url_dub)
    : (targetItem.url_dub || targetItem.url_leg);

  startStream({
    id: targetItem.id,
    title: targetItem.title,
    subtitle: `${targetItem.year} • ${targetItem.category}`,
    url: chosenUrl,
    altUrls: targetItem.alt_urls || []
  });
}

function switchAudioTrack(mode) {
  if (!state.currentMedia) return;
  const video = document.getElementById('videoPlayer');
  if (video && video.currentTime > 5) {
    state.pendingResumeTime = Math.floor(video.currentTime);
  }
  state.audioMode = mode;
  document.getElementById('btnDub').classList.toggle('active', mode === 'dub');
  document.getElementById('btnLeg').classList.toggle('active', mode === 'leg');

  if (state.currentEpisode) {
    playSeriesEpisode(state.currentMedia, state.currentEpisode, true);
    return;
  }

  const url = mode === 'leg' ? state.currentMedia.url_leg : state.currentMedia.url_dub;
  if (url) {
    startStream({
      id: state.currentMedia.id,
      title: state.currentMedia.title,
      subtitle: mode === 'leg' ? 'Áudio Original • Legendado' : 'Áudio Dublado',
      url,
      altUrls: state.currentMedia.alt_urls || []
    });
  }
}

function openChannelPlayer(ch) {
  state.pendingResumeTime = 0;
  state.currentEpisode = null;
  state.currentMedia = { ...ch, type: 'canal', cleanTitle: ch.name, year: 'Ao Vivo', poster: ch.logo || '' };
  document.getElementById('playerAudioSwitch').classList.add('hidden');
  document.getElementById('episodesSection').classList.add('hidden');
  recordRecentWatched(state.currentMedia);
  startStream({
    id: ch.id,
    title: ch.name,
    subtitle: ch.program || 'TV Ao Vivo',
    url: ch.url
  });
}

function startStream({ id, title, subtitle, url, altUrls = [] }) {
  state.currentUrl = url;
  state.altUrls = Array.isArray(altUrls) ? altUrls : [];
  state.altIndex = Math.max(0, state.altUrls.indexOf(url));
  const overlay = document.getElementById('playerOverlay');
  const video = document.getElementById('videoPlayer');
  const statusBanner = document.getElementById('playerStatusBanner');

  document.getElementById('playerTitle').textContent = title;
  document.getElementById('playerSubtitle').textContent = subtitle;
  document.getElementById('playerFavBtn').textContent = isFav(id) ? '♥' : '♡';

  overlay.classList.remove('hidden');
  statusBanner.classList.remove('hidden');
  statusBanner.textContent = 'Conectando ao stream...';

  if (state.hls) {
    state.hls.destroy();
    state.hls = null;
  }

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

  video.addEventListener('timeupdate', () => {
    const cur = Math.floor(video.currentTime || 0);
    if (Math.abs(cur - lastSavedSec) >= 5) {
      lastSavedSec = cur;
      savePlaybackProgress(video.currentTime, video.duration);
    }
  });

  video.addEventListener('pause', () => {
    savePlaybackProgress(video.currentTime, video.duration);
  });
})();

function closePlayer() {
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
    state.currentMedia = { id: 'direct', title: 'Transmissão Direta', type: 'canal' };
    startStream({
      id: 'direct',
      title: 'Transmissão Direta',
      subtitle: 'Link personalizado',
      url: u.trim()
    });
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
    showToast('Link .m3u8 copiado!');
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
      const seenKeys = new Set(baseItems.map(x => `${x.type}:${x.title}`));
      extraSeries.forEach(s => { if (!seenKeys.has(`${s.type}:${s.title}`)) baseItems.push(s); });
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
