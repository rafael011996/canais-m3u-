let state = {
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
  favorites: JSON.parse(localStorage.getItem('tvcampao_favs') || '[]'),
  currentMedia: null,
  currentEpisode: null,
  selectedSeason: 1,
  audioMode: 'dub',
  currentUrl: '',
  altUrls: [],
  altIndex: 0,
  hls: null
};

const TAB_TITLES = {
  inicio: 'TvCampão',
  series: 'Séries',
  filmes: 'Filmes',
  aovivo: 'Ao vivo',
  esportes: 'Esportes',
  favoritos: 'Favoritos'
};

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

function saveFavorites() {
  localStorage.setItem('tvcampao_favs', JSON.stringify(state.favorites));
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
  saveFavorites();
  renderCurrentTab();
}

function toggleCurrentFavorite() {
  if (!state.currentMedia) return;
  toggleFavorite(state.currentMedia.id);
  const btn = document.getElementById('playerFavBtn');
  btn.textContent = isFav(state.currentMedia.id) ? '♥' : '♡';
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
  if (['inicio', 'series', 'filmes', 'favoritos'].includes(state.tab)) {
    renderVodView();
  } else if (state.tab === 'aovivo') {
    renderLiveTvView();
  } else if (state.tab === 'esportes') {
    renderSportsView();
  }
}

function createPosterCard(item, topRank = null) {
  const safeTitle = item.cleanTitle.replace(/'/g, '');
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
  el.onclick = () => openMediaPlayer(item);
  return el;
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

function renderVodView() {
  const container = document.getElementById('vodRows');
  container.innerHTML = '';

  const rawQ = state.search.trim();
  const hasQuery = normText(rawQ).length > 0;

  // Combina resultados locais com os resultados completos vindos da API
  let basePool = state.vod;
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
    basePool = Array.from(merged.values());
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

  if (!pool.length) {
    container.innerHTML = `<div style="padding: 36px 16px; color: var(--muted); font-size: 14px;">
      ${state.tab === 'favoritos' ? 'Nenhum título favoritado ainda.' : 'Nenhum título encontrado nesta seção.'}
    </div>`;
    return;
  }

  if (state.tab === 'inicio') {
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
    renderVodRow(container, 'Top 10 séries da semana', 'em alta na lista', pool, true);
    renderVodRow(container, 'Séries novas', 'as últimas que entraram na lista', pool.slice(10), false);
  } else if (state.tab === 'filmes') {
    renderVodRow(container, 'Top 10 filmes da semana', 'em alta no catálogo', pool, true);
    renderVodRow(container, 'Adicionados recentemente', 'filmes disponíveis', pool.slice(10), false);
  } else {
    renderVodRow(container, 'Seus favoritos', 'salvos neste aparelho', pool, false);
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

function playSeriesEpisode(item, epMeta) {
  state.currentEpisode = epMeta;
  state.selectedSeason = epMeta.season;
  updateAudioButtonsForSource(epMeta);

  const chosenUrl =
    state.audioMode === 'leg'
      ? (epMeta.url_leg || epMeta.url_dub || epMeta.url)
      : (epMeta.url_dub || epMeta.url || epMeta.url_leg);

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
    row.onclick = () => playSeriesEpisode(item, ep);
    epList.appendChild(row);
  });
}

function openMediaPlayer(item) {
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

  state.currentMedia = targetItem;
  state.audioMode = 'dub';

  if (targetItem.episodes && targetItem.episodes.length > 0) {
    const firstEp = parseEpisodeMeta(targetItem.episodes[0], 0);
    state.selectedSeason = firstEp.season;
    playSeriesEpisode(targetItem, firstEp);
    return;
  }

  state.currentEpisode = null;
  document.getElementById('episodesSection').classList.add('hidden');
  updateAudioButtonsForSource(targetItem);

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
  state.audioMode = mode;
  document.getElementById('btnDub').classList.toggle('active', mode === 'dub');
  document.getElementById('btnLeg').classList.toggle('active', mode === 'leg');

  if (state.currentEpisode) {
    playSeriesEpisode(state.currentMedia, state.currentEpisode);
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
  state.currentMedia = ch;
  document.getElementById('playerAudioSwitch').classList.add('hidden');
  document.getElementById('episodesSection').classList.add('hidden');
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

function closePlayer() {
  const video = document.getElementById('videoPlayer');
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
}

function promptDirectUrl() {
  const u = prompt('Cole a URL direta do canal ou filme (.m3u8 / .mp4):');
  if (u && u.trim().startsWith('http')) {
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

  // 1) Safari iOS / macOS WebKit
  if (typeof video.webkitSupportsPresentationMode === 'function' && video.webkitSupportsPresentationMode('picture-in-picture')) {
    const nextMode = video.webkitPresentationMode === 'picture-in-picture' ? 'inline' : 'picture-in-picture';
    video.webkitSetPresentationMode(nextMode);
    return;
  }

  // 2) Padrão W3C (Chrome, Edge, Safari recente)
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

function handleSearchInput(val) {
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
          renderCurrentTab();
        }
      }
    } catch (err) {
      if (err.name !== 'AbortError') {
        state.isSearchingServer = false;
        renderCurrentTab();
      }
    }
  }, 240);
}

const searchEl = document.getElementById('globalSearch');
searchEl.addEventListener('input', e => handleSearchInput(e.target.value));
searchEl.addEventListener('search', e => handleSearchInput(e.target.value));
searchEl.addEventListener('keydown', e => {
  if (e.key === 'Enter') {
    e.preventDefault();
    handleSearchInput(e.target.value);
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

loadAllData();
