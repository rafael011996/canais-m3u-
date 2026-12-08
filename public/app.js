// Estado Global do Portal Streaming, VOD & Esportes (v9 - Logos Reais + Posição na Tabela)
let catalog = [];
let sportsEvents = [];
let activeTab = "inicio";
let activeSportCategory = "Tudo";
let searchQuery = "";
let currentItem = null;
let currentVersionIndex = 0;
let currentServerIndex = 0;
let currentEpisodeIndex = 0;
let hlsInstance = null;
let idleTimer = null;
let favorites = JSON.parse(localStorage.getItem("hypetv_favs") || "[]");
let reminders = JSON.parse(localStorage.getItem("hypetv_reminders") || "[]");

const video = document.getElementById("videoPlayer");
const speeds = [1, 1.25, 1.5, 2];
let speedIdx = 0;

// Relógio no topo
setInterval(() => {
  const now = new Date();
  document.getElementById("navClock").textContent = now.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}, 1000);

// Google Cast SDK
window["__onGCastApiAvailable"] = function (isAvailable) {
  if (isAvailable && window.cast && window.cast.framework) {
    cast.framework.CastContext.getInstance().setOptions({
      receiverApplicationId: chrome.cast.media.DEFAULT_MEDIA_RECEIVER_APP_ID,
      autoJoinPolicy: chrome.cast.AutoJoinPolicy.ORIGIN_SCOPED
    });
    const st = document.getElementById("chromecastStatus");
    if (st) st.textContent = "Chromecast pronto na rede local";
  }
};

// Inicialização Geral
async function initPortal() {
  await Promise.all([loadCatalogData(), loadSportsData(false)]);
  renderHero();
  renderCatalog();
  renderSportsHub();
  checkDeepLinkPlay();
}

async function loadCatalogData() {
  try {
    const res = await fetch("/api/catalog");
    const data = await res.json();
    catalog = data.items || [];
  } catch (err) {
    console.warn("Erro ao carregar catálogo:", err);
    catalog = [];
  }
}

async function loadSportsData(notify = false) {
  try {
    const res = await fetch("/api/jogos");
    const data = await res.json();
    sportsEvents = data.events || [];
    renderSportsHub();
    if (notify) showToast(`Grade esportiva atualizada (${sportsEvents.length} eventos)`);
  } catch (err) {
    console.warn("Erro ao carregar jogos do dia:", err);
  }
}

function checkDeepLinkPlay() {
  const params = new URLSearchParams(window.location.search);
  const streamUrl = params.get("play");
  const titleParam = params.get("title");
  const tParam = parseFloat(params.get("t") || "0");
  if (streamUrl) {
    const directItem = {
      id: "direct-tv",
      title: titleParam || "Transmissão Direta TV",
      type: "aovivo",
      year: "2026",
      genres: ["Ao Vivo / Cast"],
      synopsis: "Reprodução iniciada via link direto / QR Code Mandar pra TV.",
      poster: "https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=400&q=80",
      versions: [{ label: "Stream Direto", servers: [{ name: "Opção 1", url: streamUrl }] }]
    };
    openDetail(directItem, true, tParam);
  }
}

function setActiveTab(tab) {
  activeTab = tab;
  document.querySelectorAll(".nav-btn").forEach(b => b.classList.toggle("active", b.dataset.tab === tab));

  const heroEl = document.getElementById("heroSection");
  const catEl = document.getElementById("catalogContainer");
  const sportsEl = document.getElementById("sportsHub");

  if (tab === "esportes") {
    heroEl.classList.add("hidden");
    catEl.classList.add("hidden");
    sportsEl.classList.remove("hidden");
    renderSportsHub();
  } else {
    sportsEl.classList.add("hidden");
    catEl.classList.remove("hidden");
    const showHero = tab === "inicio";
    heroEl.classList.toggle("hidden", !showHero);
    catEl.classList.toggle("no-hero", !showHero);
    renderCatalog();
  }
}

function handleSearch(val) {
  searchQuery = val.trim().toLowerCase();
  if (activeTab === "esportes") {
    document.getElementById("sportsSearchInput").value = val;
    renderSportsHub();
  } else {
    renderCatalog();
  }
}

/* =========================================================
   CENTRAL DE ESPORTES & JOGOS DO DIA (ESCUDOS + POSIÇÃO TABELA)
   ========================================================= */
function getCrestColor(name) {
  const palette = ["#e50914", "#2563eb", "#16a34a", "#d97706", "#7c3aed", "#0891b2", "#db2777", "#4f46e5"];
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = name.charCodeAt(i) + ((hash << 5) - hash);
  return palette[Math.abs(hash) % palette.length];
}

function getInitials(name) {
  return name.split(/\s+/).map(p => p[0]).join("").substring(0, 3).toUpperCase();
}

function formatRankBadge(rank) {
  if (!rank && rank !== 0) return "";
  const str = String(rank).trim();
  const num = parseInt(str.replace(/\D/g, ""), 10);
  let zoneClass = "";
  if (!isNaN(num)) {
    if (num <= 4) zoneClass = "top-zone";
    else if (num >= 17) zoneClass = "danger-zone";
  }
  const label = str.endsWith("º") || str.endsWith("°") || isNaN(num) ? str : `${num}º`;
  return `<span class="rank-pill ${zoneClass}" title="Posição atual na tabela">${label}</span>`;
}

function renderTeamLogo(teamName, logoUrl, size = "large") {
  const initials = getInitials(teamName);
  const bg = getCrestColor(teamName);
  if (size === "mini") {
    if (logoUrl) {
      return `<img class="mini-crest-img" src="${logoUrl}" alt="${teamName}" onerror="this.outerHTML='<span class=\'mini-crest\' style=\'background:${bg}\'>${initials}</span>'" />`;
    }
    return `<span class="mini-crest" style="background:${bg}">${initials}</span>`;
  }
  if (logoUrl) {
    return `
      <div class="team-crest-wrap">
        <img class="team-crest-img" src="${logoUrl}" alt="${teamName}" onerror="this.outerHTML='<div class=\'team-crest-fallback\' style=\'background:${bg}\'>${initials}</div>'" />
      </div>
    `;
  }
  return `
    <div class="team-crest-wrap">
      <div class="team-crest-fallback" style="background:${bg}">${initials}</div>
    </div>
  `;
}

function renderSportsHub() {
  const q = (document.getElementById("sportsSearchInput")?.value || "").trim().toLowerCase();

  const categories = ["Tudo", "Futebol", "Fórmula 1 e motor", "Basquete", "Lutas", "Esports / CS2", "Outros esportes"];
  const counts = { Tudo: sportsEvents.length };
  sportsEvents.forEach(ev => {
    const cat = ev.sport || "Outros esportes";
    counts[cat] = (counts[cat] || 0) + 1;
  });

  document.getElementById("sportsCategoryPills").innerHTML = categories
    .filter(c => c === "Tudo" || counts[c] > 0)
    .map(cat => `
      <button class="sport-pill ${activeSportCategory === cat ? "active" : ""}" onclick="selectSportCategory('${cat}')">
        <span>${cat}</span>
        <span class="pill-count">${counts[cat] || 0}</span>
      </button>
    `).join("");

  const filtered = sportsEvents.filter(ev => {
    if (activeSportCategory !== "Tudo" && ev.sport !== activeSportCategory) return false;
    if (q) {
      const chNames = (ev.channels || []).map(c => c.name).join(" ");
      const blob = `${ev.title || ""} ${ev.homeTeam || ""} ${ev.awayTeam || ""} ${ev.league || ""} ${chNames}`.toLowerCase();
      if (!blob.includes(q)) return false;
    }
    return true;
  });

  const liveList = filtered.filter(e => e.status === "live");
  const upcomingList = filtered.filter(e => e.status !== "live");

  document.getElementById("liveEventsCount").textContent = `${liveList.length} ${liveList.length === 1 ? "evento" : "eventos"}`;
  document.getElementById("upcomingEventsCount").textContent = `${upcomingList.length} ${upcomingList.length === 1 ? "evento" : "eventos"}`;

  // Renderiza Cards Ao Vivo Agora
  const liveGrid = document.getElementById("liveEventsGrid");
  if (!liveList.length) {
    liveGrid.innerHTML = `<p style="color:#9ca3af;font-size:13px;">Nenhum evento ao vivo neste filtro agora.</p>`;
  } else {
    liveGrid.innerHTML = liveList.map(ev => {
      const progressPct = Math.min(95, Math.max(15, Math.round(((ev.elapsedMin || 45) / 120) * 100)));
      const matchupHtml = (ev.homeTeam && ev.awayTeam) ? `
        <div class="lec-matchup">
          <div class="lec-team">
            ${renderTeamLogo(ev.homeTeam, ev.homeLogo, "large")}
            <span class="lec-team-name">${ev.homeTeam}</span>
            ${formatRankBadge(ev.homeRank)}
          </div>
          <div class="lec-center-col">
            ${ev.score ? `<span class="lec-score">${ev.score}</span>` : `<span class="lec-vs">x</span>`}
          </div>
          <div class="lec-team">
            ${renderTeamLogo(ev.awayTeam, ev.awayLogo, "large")}
            <span class="lec-team-name">${ev.awayTeam}</span>
            ${formatRankBadge(ev.awayRank)}
          </div>
        </div>
      ` : `
        <div class="lec-single-event">
          <div class="channel-square-logo">${(ev.channels[0]?.name || "AO VIVO").substring(0, 8)}</div>
          <div class="lec-single-title">${ev.title}</div>
        </div>
      `;

      const channelsHtml = (ev.channels || []).map((ch, idx) => `
        <button class="channel-chip" onclick="event.stopPropagation(); watchSportEvent('${ev.id}', ${idx})" title="Assistir em ${ch.name}">
          📺 ${ch.name}
        </button>
      `).join("");

      return `
        <div class="live-event-card" onclick="watchSportEvent('${ev.id}', 0)">
          <div class="lec-top">
            <span class="lec-league">🏆 ${ev.league}</span>
            <span class="lec-live-tag">● Ao vivo</span>
          </div>
          ${matchupHtml}
          <div>
            <div class="lec-progress-bar"><div class="lec-progress-fill" style="width:${progressPct}%"></div></div>
            <div class="lec-bottom">
              <div class="channel-chips">${channelsHtml}</div>
              <span class="lec-elapsed">há ${ev.elapsedMin || 30} min</span>
            </div>
          </div>
        </div>
      `;
    }).join("");
  }

  // Renderiza Lista: Hoje, mais tarde
  const upContainer = document.getElementById("upcomingEventsList");
  if (!upcomingList.length) {
    upContainer.innerHTML = `<p style="color:#9ca3af;font-size:13px;">Nenhum jogo programado para mais tarde neste filtro.</p>`;
  } else {
    upContainer.innerHTML = upcomingList.map(ev => {
      const isReminded = reminders.includes(ev.id);
      const matchHtml = (ev.homeTeam && ev.awayTeam) ? `
        <span class="up-team-inline">
          ${renderTeamLogo(ev.homeTeam, ev.homeLogo, "mini")}
          <span>${ev.homeTeam}</span>
          ${formatRankBadge(ev.homeRank)}
        </span>
        <span class="up-vs-muted">x</span>
        <span class="up-team-inline">
          ${renderTeamLogo(ev.awayTeam, ev.awayLogo, "mini")}
          <span>${ev.awayTeam}</span>
          ${formatRankBadge(ev.awayRank)}
        </span>
        ${ev.stage ? `<span class="up-stage-badge">${ev.stage}</span>` : ""}
      ` : `
        <span class="mini-crest" style="background:#1f2937">🏆</span>
        <span>${ev.title}</span>
      `;

      const channelsHtml = (ev.channels || []).map((ch, idx) => `
        <button class="channel-chip" onclick="watchSportEvent('${ev.id}', ${idx})">
          📺 ${ch.name}
        </button>
      `).join("");

      return `
        <div class="upcoming-row">
          <div class="up-time-col">
            <span class="up-time">${ev.time}</span>
            <span class="up-countdown">${ev.startsIn || "Hoje"}</span>
          </div>
          <div class="up-match-col">
            <div class="up-match-text">${matchHtml}</div>
          </div>
          <div class="up-right-col">
            <div class="up-league-info">
              <div class="up-league-name">🏆 ${ev.league}</div>
              <div class="up-actions">
                ${channelsHtml}
                <button class="watch-now-mini-btn" onclick="watchSportEvent('${ev.id}', 0)">▶ Assistir</button>
                <button class="remind-btn ${isReminded ? "reminded" : ""}" onclick="toggleReminder('${ev.id}')" title="Lembrar jogo">
                  ${isReminded ? "🔔" : "🔕"}
                </button>
              </div>
            </div>
          </div>
        </div>
      `;
    }).join("");
  }
}

function selectSportCategory(cat) {
  activeSportCategory = cat;
  renderSportsHub();
}

function toggleReminder(eventId) {
  if (reminders.includes(eventId)) {
    reminders = reminders.filter(id => id !== eventId);
    showToast("Lembrete removido");
  } else {
    reminders.push(eventId);
    showToast("Lembrete ativado para este jogo!");
  }
  localStorage.setItem("hypetv_reminders", JSON.stringify(reminders));
  renderSportsHub();
}

function watchSportEvent(eventId, channelIndex = 0) {
  const ev = sportsEvents.find(e => e.id === eventId);
  if (!ev) return;

  const eventTitle = (ev.homeTeam && ev.awayTeam) ? `${ev.homeTeam} x ${ev.awayTeam}` : ev.title;
  const rankInfo = (ev.homeRank && ev.awayRank) ? ` • Tabela: ${ev.homeTeam} (${ev.homeRank}) x ${ev.awayTeam} (${ev.awayRank})` : "";
  const channels = (ev.channels && ev.channels.length)
    ? ev.channels
    : [{ name: "Canal Principal", url: "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8" }];

  const versions = channels.map(ch => ({
    label: `📺 ${ch.name}`,
    servers: [
      { name: `${ch.name} • HD`, url: ch.url },
      { name: `${ch.name} • Alternativo`, url: ch.url }
    ]
  }));

  const sportPlayerItem = {
    id: ev.id,
    title: eventTitle,
    type: "aovivo",
    sport: ev.sport,
    year: ev.status === "live" ? "AO VIVO" : ev.time,
    category: ev.league,
    genres: [ev.sport, ev.league, ev.homeRank ? `${ev.homeTeam} ${ev.homeRank}` : null, ev.awayRank ? `${ev.awayTeam} ${ev.awayRank}` : null].filter(Boolean),
    poster: ev.homeLogo || "https://images.unsplash.com/photo-1574629810360-7efbbe195018?w=400&q=80",
    synopsis: `Transmissão de ${eventTitle} pelo campeonato ${ev.league}${rankInfo}. Use o seletor no canto inferior direito do player para alternar entre os canais transmissores.`,
    versions
  };

  openDetail(sportPlayerItem, true, 0, channelIndex);
}

/* =========================================================
   CATÁLOGO VOD, HERO & PLAYER IMERSIVO
   ========================================================= */
function renderHero() {
  const featured = catalog[0];
  if (!featured) return;
  document.getElementById("heroBackdrop").style.backgroundImage = `url('${featured.backdrop || featured.poster}')`;
  document.getElementById("heroTag").textContent = `${(featured.type || "FILME").toUpperCase()} • ${featured.category || "DESTAQUE"}`;
  document.getElementById("heroTitle").textContent = featured.title;
  document.getElementById("heroMeta").textContent = `${featured.year || "2026"} • ${(featured.genres || []).join(", ")}`;
  document.getElementById("heroDesc").textContent = featured.synopsis || "";
  document.getElementById("heroPlayBtn").onclick = () => openDetail(featured, true);
  document.getElementById("heroInfoBtn").onclick = () => openDetail(featured, false);
}

function getFilteredCatalog() {
  return catalog.filter(item => {
    if (activeTab === "filmes" && item.type !== "filme") return false;
    if (activeTab === "series" && item.type !== "serie") return false;
    if (activeTab === "aovivo" && item.type !== "aovivo") return false;
    if (activeTab === "favoritos" && !favorites.includes(item.id)) return false;
    if (searchQuery) {
      const hay = `${item.title} ${(item.genres || []).join(" ")} ${item.category || ""}`.toLowerCase();
      if (!hay.includes(searchQuery)) return false;
    }
    return true;
  });
}

function renderCatalog() {
  const container = document.getElementById("catalogContainer");
  const list = getFilteredCatalog();
  if (!list.length) {
    container.innerHTML = `<p style="color:#9ca3af;padding:24px 0;">Nenhum título encontrado nesta seção.</p>`;
    return;
  }

  const groups = {};
  list.forEach(item => {
    const cat = item.category || (item.type === "serie" ? "Séries em Alta" : item.type === "aovivo" ? "Canais Ao Vivo" : "Filmes no Catálogo");
    if (!groups[cat]) groups[cat] = [];
    groups[cat].push(item);
  });

  container.innerHTML = Object.entries(groups).map(([cat, items]) => `
    <div class="row-block">
      <h2 class="row-title">${cat}</h2>
      <div class="cards-row">
        ${items.map(item => `
          <div class="media-card" onclick='openDetailById("${item.id}")'>
            <img src="${item.poster}" alt="${item.title}" loading="lazy" />
            <div class="media-card-info">
              <div class="media-card-title">${item.title}</div>
              <div class="media-card-sub">${item.year || ""} • ${(item.genres || [])[0] || item.type}</div>
            </div>
          </div>
        `).join("")}
      </div>
    </div>
  `).join("");
}

function openDetailById(id) {
  const item = catalog.find(x => x.id === id);
  if (item) openDetail(item, true);
}

function openDetail(item, autoplay = true, startTime = 0, versionIdx = 0) {
  currentItem = item;
  currentVersionIndex = versionIdx;
  currentServerIndex = 0;
  currentEpisodeIndex = 0;

  document.getElementById("detailOverlay").classList.remove("hidden");
  document.getElementById("detailCategory").textContent = `${(item.type || "VOD").toUpperCase()} • ${item.category || "CATÁLOGO"}`;
  document.getElementById("detailTitle").textContent = item.title;
  document.getElementById("detailSynopsis").textContent = item.synopsis || "Sem sinopse cadastrada.";

  const badges = [item.year, ...(item.genres || [])].filter(Boolean);
  document.getElementById("detailBadges").innerHTML = badges.map(b => `<span class="badge">${b}</span>`).join("");

  document.getElementById("footerPoster").src = item.poster || "";
  document.getElementById("footerTitle").textContent = item.title;
  document.getElementById("footerMeta").textContent = item.category || "Reproduzindo agora";

  updateFavoriteButton();
  renderSimilarItems(item);
  setupPlayerMenus();

  document.getElementById("detailWatchBtn").onclick = () => loadCurrentStream(true, 0);
  if (autoplay) loadCurrentStream(true, startTime);
}

function closeDetail() {
  video.pause();
  if (hlsInstance) { hlsInstance.destroy(); hlsInstance = null; }
  document.getElementById("detailOverlay").classList.add("hidden");
}

function renderSimilarItems(item) {
  const grid = document.getElementById("similarGrid");
  const heading = document.getElementById("similarHeading");

  if (item.type === "aovivo" && sportsEvents.length > 0) {
    heading.textContent = "Outros jogos e eventos hoje";
    const others = sportsEvents.filter(e => e.id !== item.id).slice(0, 6);
    grid.innerHTML = others.map(ev => {
      const label = (ev.homeTeam && ev.awayTeam) ? `${ev.homeTeam} x ${ev.awayTeam}` : ev.title;
      return `
        <div class="similar-card" onclick="watchSportEvent('${ev.id}', 0)">
          <div style="aspect-ratio:2/3;background:#161b26;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:8px;text-align:center;">
            <span style="font-size:10px;color:#fbbf24;font-weight:700;margin-bottom:6px;">${ev.status === "live" ? "● AO VIVO" : ev.time}</span>
            <span style="font-size:11px;font-weight:700;line-height:1.25;">${label}</span>
          </div>
          <div class="similar-card-title">${ev.channels[0]?.name || ev.sport}</div>
          <div class="similar-card-meta">${ev.league}</div>
        </div>
      `;
    }).join("");
    return;
  }

  heading.textContent = "Mais como este";
  const itemGenres = new Set((item.genres || []).map(g => g.toLowerCase()));
  const titleWords = item.title.toLowerCase().split(/\s+/).filter(w => w.length > 3);

  const scored = catalog
    .filter(other => other.id !== item.id)
    .map(other => {
      let score = 0;
      if (other.type === item.type) score += 2;
      if (other.category && other.category === item.category) score += 2;
      (other.genres || []).forEach(g => {
        if (itemGenres.has(g.toLowerCase())) score += 4;
      });
      titleWords.forEach(w => {
        if (other.title.toLowerCase().includes(w)) score += 3;
      });
      return { other, score };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 6);

  if (!scored.length) {
    grid.innerHTML = `<small style="color:#9ca3af;">Sem sugestões relacionadas.</small>`;
    return;
  }

  grid.innerHTML = scored.map(({ other }) => `
    <div class="similar-card" onclick='openDetailById("${other.id}")'>
      <img src="${other.poster}" alt="${other.title}" loading="lazy" />
      <div class="similar-card-title">${other.title}</div>
      <div class="similar-card-meta">${other.year || ""}</div>
    </div>
  `).join("");
}

function updateFavoriteButton() {
  if (!currentItem) return;
  const isFav = favorites.includes(currentItem.id);
  document.getElementById("detailFavBtn").textContent = isFav ? "♥ Salvo" : "♡";
}

function toggleCurrentFavorite() {
  if (!currentItem) return;
  if (favorites.includes(currentItem.id)) {
    favorites = favorites.filter(id => id !== currentItem.id);
    showToast("Removido dos favoritos");
  } else {
    favorites.push(currentItem.id);
    showToast("Adicionado aos favoritos");
  }
  localStorage.setItem("hypetv_favs", JSON.stringify(favorites));
  updateFavoriteButton();
}

function setupPlayerMenus() {
  const isSerie = currentItem.type === "serie" && Array.isArray(currentItem.episodes) && currentItem.episodes.length > 0;
  document.getElementById("episodesAnchor").classList.toggle("hidden", !isSerie);

  if (isSerie) {
    document.getElementById("episodesList").innerHTML = currentItem.episodes.map((ep, idx) => `
      <button class="menu-item ${idx === currentEpisodeIndex ? "active" : ""}" onclick="selectEpisode(${idx})">
        ${ep.title || `Episódio ${idx + 1}`}
      </button>
    `).join("");
  }

  const versions = getActiveVersions();
  document.getElementById("audioOptionsList").innerHTML = versions.map((v, idx) => `
    <button class="menu-item ${idx === currentVersionIndex ? "active" : ""}" onclick="selectVersion(${idx})">
      ${v.label}
    </button>
  `).join("");

  const servers = (versions[currentVersionIndex] && versions[currentVersionIndex].servers) || [];
  document.getElementById("serverOptionsList").innerHTML = servers.map((s, idx) => `
    <button class="menu-item ${idx === currentServerIndex ? "active" : ""}" onclick="selectServer(${idx})">
      ${s.name}
    </button>
  `).join("");

  const activeVer = versions[currentVersionIndex];
  document.getElementById("currentAudioLabel").textContent = activeVer ? activeVer.label : "Áudio original";
}

function getActiveVersions() {
  if (currentItem.type === "serie" && currentItem.episodes && currentItem.episodes[currentEpisodeIndex]) {
    return currentItem.episodes[currentEpisodeIndex].versions || [];
  }
  return currentItem.versions || [];
}

function getActiveStreamUrl() {
  const versions = getActiveVersions();
  const ver = versions[currentVersionIndex] || versions[0];
  if (!ver || !ver.servers || !ver.servers.length) return "";
  const srv = ver.servers[currentServerIndex] || ver.servers[0];
  return srv.url || "";
}

function selectVersion(idx) {
  const keepTime = video.currentTime || 0;
  currentVersionIndex = idx;
  currentServerIndex = 0;
  setupPlayerMenus();
  loadCurrentStream(true, keepTime);
  document.getElementById("audioServerMenu").classList.add("hidden");
}

function selectServer(idx) {
  const keepTime = video.currentTime || 0;
  currentServerIndex = idx;
  setupPlayerMenus();
  loadCurrentStream(true, keepTime);
  document.getElementById("audioServerMenu").classList.add("hidden");
}

function selectEpisode(idx) {
  currentEpisodeIndex = idx;
  currentVersionIndex = 0;
  currentServerIndex = 0;
  setupPlayerMenus();
  loadCurrentStream(true, 0);
  document.getElementById("episodesMenu").classList.add("hidden");
}

function loadCurrentStream(autoplay = true, startTime = 0) {
  const url = getActiveStreamUrl();
  const epTitle = (currentItem.type === "serie" && currentItem.episodes && currentItem.episodes[currentEpisodeIndex])
    ? ` • ${currentItem.episodes[currentEpisodeIndex].title}` : "";

  document.getElementById("playerTopTitle").textContent = `${currentItem.title}${epTitle}`;
  document.getElementById("playerTopSub").textContent = currentItem.category || "Reprodução";

  if (!url) {
    showToast("Stream indisponível para esta opção.");
    return;
  }

  if (hlsInstance) { hlsInstance.destroy(); hlsInstance = null; }

  if (url.includes(".m3u8") && window.Hls && Hls.isSupported()) {
    hlsInstance = new Hls();
    hlsInstance.loadSource(url);
    hlsInstance.attachMedia(video);
    hlsInstance.on(Hls.Events.MANIFEST_PARSED, () => {
      if (startTime > 0 && isFinite(video.duration)) video.currentTime = startTime;
      if (autoplay) video.play().catch(() => {});
    });
  } else {
    video.src = url;
    video.onloadedmetadata = () => {
      if (startTime > 0 && isFinite(video.duration)) video.currentTime = startTime;
      if (autoplay) video.play().catch(() => {});
    };
  }
}

function resetPlayerIdle() {
  const wrapper = document.getElementById("playerWrapper");
  wrapper.classList.remove("idle");
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (!video.paused) wrapper.classList.add("idle");
  }, 3200);
}

function handleVideoStageClick(e) {
  if (e.target === video) togglePlay();
}

function togglePlay() {
  if (video.paused) video.play().catch(() => {});
  else video.pause();
}

video.addEventListener("play", () => {
  document.getElementById("playPauseBtn").textContent = "❚❚";
  resetPlayerIdle();
});
video.addEventListener("pause", () => {
  document.getElementById("playPauseBtn").textContent = "▶";
  document.getElementById("playerWrapper").classList.remove("idle");
});

function skipTime(sec) {
  if (!isFinite(video.duration)) return;
  video.currentTime = Math.max(0, Math.min(video.duration, video.currentTime + sec));
}

function toggleMute() {
  video.muted = !video.muted;
  document.getElementById("muteBtn").textContent = video.muted ? "🔇" : "🔊";
}

function changeVolume(val) {
  video.volume = parseFloat(val);
  video.muted = video.volume === 0;
  document.getElementById("muteBtn").textContent = video.muted ? "🔇" : "🔊";
}

function cycleSpeed() {
  speedIdx = (speedIdx + 1) % speeds.length;
  video.playbackRate = speeds[speedIdx];
  document.getElementById("speedBtn").textContent = `${speeds[speedIdx]}x`;
}

async function togglePiP() {
  try {
    if (document.pictureInPictureElement) await document.exitPictureInPicture();
    else if (document.pictureInPictureEnabled) await video.requestPictureInPicture();
  } catch (e) { showToast("PiP não suportado neste navegador."); }
}

function toggleObjectFit() {
  video.style.objectFit = video.style.objectFit === "cover" ? "contain" : "cover";
  showToast(`Ajuste de tela: ${video.style.objectFit}`);
}

function toggleFullscreen() {
  const wrapper = document.getElementById("playerWrapper");
  if (!document.fullscreenElement) wrapper.requestFullscreen().catch(() => {});
  else document.exitFullscreen().catch(() => {});
}

function toggleAudioMenu(e) {
  e.stopPropagation();
  document.getElementById("episodesMenu").classList.add("hidden");
  document.getElementById("audioServerMenu").classList.toggle("hidden");
}

function toggleEpisodesMenu(e) {
  e.stopPropagation();
  document.getElementById("audioServerMenu").classList.add("hidden");
  document.getElementById("episodesMenu").classList.toggle("hidden");
}

document.addEventListener("click", () => {
  document.getElementById("audioServerMenu").classList.add("hidden");
  document.getElementById("episodesMenu").classList.add("hidden");
});

video.addEventListener("timeupdate", () => {
  if (!isFinite(video.duration) || !video.duration) {
    document.getElementById("currentTimeLabel").textContent = "AO VIVO";
    document.getElementById("durationLabel").textContent = "LIVE";
    document.getElementById("progressFill").style.width = "100%";
    return;
  }
  const pct = (video.currentTime / video.duration) * 100;
  document.getElementById("progressFill").style.width = `${pct}%`;
  document.getElementById("progressThumb").style.left = `${pct}%`;
  document.getElementById("currentTimeLabel").textContent = formatTime(video.currentTime);
  document.getElementById("durationLabel").textContent = formatTime(video.duration);
});

function previewProgress(e) {
  if (!isFinite(video.duration) || !video.duration) return;
  const rect = e.currentTarget.getBoundingClientRect();
  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  const preview = document.getElementById("progressPreview");
  preview.style.display = "block";
  preview.style.left = `${ratio * 100}%`;
  preview.textContent = formatTime(ratio * video.duration);
}

function hideProgressPreview() {
  document.getElementById("progressPreview").style.display = "none";
}

function seekVideo(e) {
  if (!isFinite(video.duration) || !video.duration) return;
  const rect = e.currentTarget.getBoundingClientRect();
  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  video.currentTime = ratio * video.duration;
}

function formatTime(sec) {
  if (!sec || isNaN(sec)) return "00:00";
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

document.addEventListener("keydown", (e) => {
  if (document.getElementById("detailOverlay").classList.contains("hidden")) return;
  if (document.activeElement.tagName === "INPUT") return;
  if (e.code === "Space") { e.preventDefault(); togglePlay(); }
  else if (e.code === "ArrowLeft") skipTime(-10);
  else if (e.code === "ArrowRight") skipTime(10);
  else if (e.key.toLowerCase() === "f") toggleFullscreen();
  else if (e.key.toLowerCase() === "m") toggleMute();
  else if (e.code === "Escape") closeDetail();
});

// MANDAR PRA TV
function openCastModal(item) {
  const target = item || currentItem;
  const modal = document.getElementById("castModal");
  modal.classList.remove("hidden");

  const streamUrl = target ? getActiveStreamUrl() : window.location.href;
  const curSec = Math.floor(video.currentTime || 0);
  const sharePortalUrl = `${window.location.origin}/?play=${encodeURIComponent(streamUrl)}&title=${encodeURIComponent(target ? target.title : "HypeTV")}&t=${curSec}`;

  document.getElementById("castItemName").textContent = target
    ? `Transmitir "${target.title}" para sua Smart TV:`
    : "Conectar portal à sua Smart TV:";
  document.getElementById("qrTimeTag").textContent = formatTime(curSec);
  document.getElementById("castQrImg").src = `https://api.qrserver.com/v1/create-qr-code/?size=180x180&data=${encodeURIComponent(sharePortalUrl)}`;
}

function closeCastModal() {
  document.getElementById("castModal").classList.add("hidden");
}

function triggerChromecast() {
  const streamUrl = getActiveStreamUrl();
  if (!streamUrl) {
    showToast("Abra um filme, jogo ou canal antes de transmitir.");
    return;
  }
  if (window.cast && window.cast.framework) {
    const context = cast.framework.CastContext.getInstance();
    context.requestSession().then(() => {
      const session = context.getCurrentSession();
      const contentType = streamUrl.includes(".m3u8") ? "application/x-mpegurl" : "video/mp4";
      const mediaInfo = new chrome.cast.media.MediaInfo(streamUrl, contentType);
      mediaInfo.metadata = new chrome.cast.media.GenericMediaMetadata();
      mediaInfo.metadata.title = currentItem ? currentItem.title : "HypeTV Stream";
      const request = new chrome.cast.media.LoadRequest(mediaInfo);
      request.currentTime = isFinite(video.duration) ? (video.currentTime || 0) : 0;
      session.loadMedia(request).then(
        () => { showToast("Transmitindo na TV via Chromecast!"); closeCastModal(); },
        (err) => { showToast("Erro ao carregar mídia no Chromecast: " + err); }
      );
    }).catch(() => {
      showToast("Nenhum Chromecast selecionado ou disponível.");
    });
  } else {
    showToast("Use o Chrome/Edge ou escaneie o QR Code abaixo na TV.");
  }
}

function copyStreamUrl() {
  const streamUrl = getActiveStreamUrl() || window.location.href;
  navigator.clipboard.writeText(streamUrl).then(() => {
    showToast("Link direto do stream copiado!");
  });
}

function openExternalIntent() {
  const streamUrl = getActiveStreamUrl();
  if (!streamUrl) {
    showToast("Nenhum stream ativo no momento.");
    return;
  }
  const isAndroid = /Android/i.test(navigator.userAgent);
  if (isAndroid) {
    window.location.href = `intent:${streamUrl}#Intent;action=android.intent.action.VIEW;type=video/*;end`;
  } else {
    window.open(streamUrl, "_blank");
  }
}

function showToast(msg) {
  const t = document.getElementById("toastMsg");
  t.textContent = msg;
  t.classList.remove("hidden");
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.add("hidden"), 3000);
}

initPortal();
