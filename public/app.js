let state = {
  tab: 'inicio',
  vod: [],
  channels: [],
  liveEvents: [],
  upcomingEvents: [],
  liveFilter: 'todos',
  sportFilter: 'Tudo',
  search: '',
  favorites: JSON.parse(localStorage.getItem('tvcampao_favs') || '[]'),
  currentMedia: null,
  currentUrl: '',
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
  const posterHtml = item.poster
    ? `<img src="${item.poster}" alt="${item.cleanTitle}" loading="lazy" onerror="this.outerHTML='<div class=\'poster-fallback\'>${item.cleanTitle.replace(/'/g, '')}</div>'">`
    : `<div class="poster-fallback">${item.cleanTitle}</div>`;

  const cardInner = `
    <div class="poster-card ${topRank ? '' : 'regular-card'}">
      <div class="poster-img-wrap">${posterHtml}</div>
      <div class="card-title-text">${item.title}</div>
      <div class="card-meta-text">${item.year} · <span class="star-gold">★</span> ${item.rating.replace('.', ',')}</div>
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

function renderVodView() {
  const container = document.getElementById('vodRows');
  container.innerHTML = '';

  const q = state.search.trim().toLowerCase();
  let pool = state.vod;

  if (state.tab === 'series') {
    pool = pool.filter(i => i.type === 'serie');
  } else if (state.tab === 'filmes') {
    pool = pool.filter(i => i.type === 'filme');
  } else if (state.tab === 'favoritos') {
    pool = pool.filter(i => isFav(i.id));
  }

  if (q) {
    pool = pool.filter(i => i.title.toLowerCase().includes(q) || i.category.toLowerCase().includes(q));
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

  const q = state.search.trim().toLowerCase();
  document.getElementById('countTodos').textContent = state.channels.length;
  document.getElementById('countFavCh').textContent = state.channels.filter(c => isFav(c.id)).length;

  let filtered = state.channels;
  if (state.liveFilter === 'favoritos') {
    filtered = filtered.filter(c => isFav(c.id));
  } else if (state.liveFilter === 'esportes') {
    filtered = filtered.filter(c => /esport|sportv|espn|premiere|combate|band sports|caze|tnt/i.test(c.group + ' ' + c.name));
  } else if (state.liveFilter === 'aberta') {
    filtered = filtered.filter(c => /aberta|globo|record|sbt|band|rede tv|cultura/i.test(c.group + ' ' + c.name));
  } else if (state.liveFilter === 'filmes') {
    filtered = filtered.filter(c => /filme|telecine|hbo|megapix|tnt|space|warner/i.test(c.group + ' ' + c.name));
  }

  if (q) {
    filtered = filtered.filter(c => c.name.toLowerCase().includes(q) || c.program.toLowerCase().includes(q));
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
  const q = state.search.trim().toLowerCase();
  const filterFn = ev => {
    const matchSport = state.sportFilter === 'Tudo' || ev.sport === state.sportFilter;
    const matchQuery = !q || `${ev.home.name} ${ev.away.name} ${ev.league}`.toLowerCase().includes(q);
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
    switchTab('aovivo');
  }
}

function openMediaPlayer(item) {
  state.currentMedia = item;
  const hasBoth = Boolean(item.url_dub && item.url_leg);
  document.getElementById('playerAudioSwitch').classList.toggle('hidden', !hasBoth);

  const epSec = document.getElementById('episodesSection');
  const epGrid = document.getElementById('episodesGrid');
  if (item.episodes && item.episodes.length > 0) {
    epSec.classList.remove('hidden');
    epGrid.innerHTML = '';
    item.episodes.forEach((ep, idx) => {
      const b = document.createElement('button');
      b.className = `ep-btn ${idx === 0 ? 'active' : ''}`;
      b.textContent = ep.code;
      b.onclick = () => {
        document.querySelectorAll('.ep-btn').forEach(x => x.classList.remove('active'));
        b.classList.add('active');
        startStream({
          id: item.id,
          title: `${item.cleanTitle} — ${ep.code}`,
          subtitle: ep.title,
          url: ep.url
        });
      };
      epGrid.appendChild(b);
    });
  } else {
    epSec.classList.add('hidden');
  }

  const streamUrl = item.url_dub || item.url_leg || (item.episodes[0] && item.episodes[0].url) || '';
  if (!streamUrl) {
    showToast('Título no catálogo sem link de stream ativo na pasta vod/.');
    return;
  }

  startStream({
    id: item.id,
    title: item.title,
    subtitle: `${item.year} • ${item.category}`,
    url: streamUrl
  });
}

function switchAudioTrack(mode) {
  if (!state.currentMedia) return;
  document.getElementById('btnDub').classList.toggle('active', mode === 'dub');
  document.getElementById('btnLeg').classList.toggle('active', mode === 'leg');
  const url = mode === 'leg' ? state.currentMedia.url_leg : state.currentMedia.url_dub;
  if (url) {
    startStream({
      id: state.currentMedia.id,
      title: state.currentMedia.title,
      subtitle: mode === 'leg' ? 'Áudio Original • Legendado' : 'Áudio Dublado',
      url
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

function startStream({ id, title, subtitle, url }) {
  state.currentUrl = url;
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

  // No Safari (iOS/macOS), HLS nativo é suportado diretamente pela tag <video>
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
    video.src = url;
    video.play().catch(() => {});
    statusBanner.classList.add('hidden');
  }
}

function closePlayer() {
  const video = document.getElementById('videoPlayer');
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
      state.vod = cat.items || [];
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

document.getElementById('globalSearch').addEventListener('input', e => {
  state.search = e.target.value;
  renderCurrentTab();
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
