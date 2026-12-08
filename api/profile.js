const crypto = require('crypto');

const TOKEN_SECRET = process.env.AUTH_SECRET || 'tvcampao-secret-key-2026-v19';
const ALLOWED_USERS = new Set(['rabarreto', 'fran']);

function verifyToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [b64, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', TOKEN_SECRET).update(b64).digest('base64url');
  if (sig !== expected) return null;
  try {
    const parsed = JSON.parse(Buffer.from(b64, 'base64url').toString('utf8'));
    const user = parsed && parsed.u ? String(parsed.u).toLowerCase() : null;
    return ALLOWED_USERS.has(user) ? user : null;
  } catch (_) {
    return null;
  }
}

function getMsTimestamp() {
  const now = new Date(Date.now() - 4 * 3600 * 1000);
  const yyyy = now.getUTCFullYear();
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(now.getUTCDate()).padStart(2, '0');
  const hh = String(now.getUTCHours()).padStart(2, '0');
  const mi = String(now.getUTCMinutes()).padStart(2, '0');
  const ss = String(now.getUTCSeconds()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss} (MS)`;
}

function emptyProfile(username) {
  return {
    username,
    favorites: [],
    searchHistory: [],
    recentWatched: [],
    continueWatching: [],
    activityLog: [],
    updatedAt: 0
  };
}

function sanitizeProfile(username, raw, existingLog = []) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const favorites = Array.isArray(data.favorites) ? data.favorites.map(String).slice(0, 300) : [];
  const searchHistory = Array.isArray(data.searchHistory) ? data.searchHistory.map(String).slice(0, 15) : [];
  const recentWatched = Array.isArray(data.recentWatched) ? data.recentWatched.slice(0, 30) : [];
  const continueWatching = Array.isArray(data.continueWatching) ? data.continueWatching.slice(0, 25) : [];

  let activityLog = Array.isArray(existingLog) ? [...existingLog] : [];
  if (data.newLogEntry && typeof data.newLogEntry === 'object') {
    activityLog.unshift({
      when: getMsTimestamp(),
      action: String(data.newLogEntry.action || 'update'),
      detail: String(data.newLogEntry.detail || ''),
      device: String(data.newLogEntry.device || 'Web')
    });
  }
  activityLog = activityLog.slice(0, 120);

  return {
    username,
    favorites,
    searchHistory,
    recentWatched,
    continueWatching,
    activityLog,
    updatedAt: Number(data.updatedAt) || Date.now()
  };
}

// Armazenamento via Upstash Redis (opcional, caso configure UPSTASH_REDIS_REST_URL)
async function redisGetProfile(username) {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  const resp = await fetch(`${url}/get/tvcampao_profile_${username}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!resp.ok) return null;
  const json = await resp.json();
  if (!json || !json.result) return emptyProfile(username);
  return typeof json.result === 'string' ? JSON.parse(json.result) : json.result;
}

async function redisSaveProfile(username, profileObj) {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return false;
  const resp = await fetch(`${url}/set/tvcampao_profile_${username}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(profileObj)
  });
  return resp.ok;
}

// Armazenamento padrão via GitHub API -> logs/profile_<username>.json
function getGitHubConfig() {
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';
  const owner = process.env.VERCEL_GIT_REPO_OWNER || process.env.GITHUB_OWNER || 'rafael011996';
  const repo = process.env.VERCEL_GIT_REPO_SLUG || process.env.GITHUB_REPO || 'canais-m3u-';
  const branch = process.env.VERCEL_GIT_COMMIT_REF || 'main';
  return { token, owner, repo, branch };
}

async function githubGetProfile(username) {
  const { token, owner, repo, branch } = getGitHubConfig();
  if (!token) return null;

  const filePath = `logs/profile_${username}.json`;
  const apiUrl = `https://api.github.com/repos/${owner}/${repo}/contents/${filePath}?ref=${encodeURIComponent(branch)}`;

  const resp = await fetch(apiUrl, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'TvCampao-Portal'
    }
  });

  if (resp.status === 404) {
    return { profile: emptyProfile(username), sha: null };
  }
  if (!resp.ok) {
    return null;
  }

  const json = await resp.json();
  const decoded = Buffer.from(json.content || '', 'base64').toString('utf8');
  const parsed = JSON.parse(decoded);
  return { profile: parsed, sha: json.sha || null };
}

async function githubSaveProfile(username, incomingPayload) {
  const { token, owner, repo, branch } = getGitHubConfig();
  if (!token) return { ok: false, reason: 'GITHUB_TOKEN_MISSING' };

  const current = await githubGetProfile(username);
  const existingLog = current && current.profile ? current.profile.activityLog : [];
  const sha = current ? current.sha : null;

  const finalProfile = sanitizeProfile(username, incomingPayload, existingLog);
  const filePath = `logs/profile_${username}.json`;
  const apiUrl = `https://api.github.com/repos/${owner}/${repo}/contents/${filePath}`;

  const body = {
    message: `chore(log): atualiza historico de ${username} [skip ci]`,
    content: Buffer.from(JSON.stringify(finalProfile, null, 2), 'utf8').toString('base64'),
    branch
  };
  if (sha) body.sha = sha;

  const putResp = await fetch(apiUrl, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'User-Agent': 'TvCampao-Portal'
    },
    body: JSON.stringify(body)
  });

  if (!putResp.ok) {
    const errTxt = await putResp.text().catch(() => '');
    return { ok: false, reason: `GITHUB_ERROR_${putResp.status}`, detail: errTxt.slice(0, 200) };
  }

  return { ok: true, profile: finalProfile };
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const authHeader = req.headers.authorization || '';
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  const username = verifyToken(token);

  if (!username) {
    return res.status(401).json({ ok: false, error: 'Não autorizado' });
  }

  // GET: carrega perfil da nuvem
  if (req.method === 'GET') {
    if (process.env.UPSTASH_REDIS_REST_URL) {
      const redisData = await redisGetProfile(username);
      if (redisData) {
        return res.status(200).json({ ok: true, storage: 'redis', profile: redisData });
      }
    }

    const ghData = await githubGetProfile(username);
    if (ghData) {
      return res.status(200).json({ ok: true, storage: 'github', profile: ghData.profile });
    }

    return res.status(200).json({
      ok: true,
      storage: 'local_only',
      profile: emptyProfile(username)
    });
  }

  // POST: salva/mescla perfil na nuvem
  if (req.method === 'POST') {
    let body = req.body;
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch (_) {
        body = {};
      }
    }
    body = body || {};

    if (process.env.UPSTASH_REDIS_REST_URL) {
      const existing = (await redisGetProfile(username)) || emptyProfile(username);
      const merged = sanitizeProfile(username, body, existing.activityLog || []);
      const saved = await redisSaveProfile(username, merged);
      if (saved) {
        return res.status(200).json({ ok: true, storage: 'redis', profile: merged });
      }
    }

    const ghSave = await githubSaveProfile(username, body);
    if (ghSave.ok) {
      return res.status(200).json({ ok: true, storage: 'github', profile: ghSave.profile });
    }

    return res.status(200).json({
      ok: true,
      storage: 'local_only',
      warning: ghSave.reason
    });
  }

  return res.status(405).json({ ok: false, error: 'Método não permitido' });
};
