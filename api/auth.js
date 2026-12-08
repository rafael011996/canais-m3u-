const crypto = require('crypto');

const USERS_DB = [
  {
    username: 'rabarreto',
    passwordHash: crypto.createHash('sha256').update('Ra928306').digest('hex'),
    displayName: 'Rafael',
    avatarLetter: 'R',
    avatarColor: '#ff6b6b'
  },
  {
    username: 'fran',
    passwordHash: crypto.createHash('sha256').update('Fran1902').digest('hex'),
    displayName: 'Fran',
    avatarLetter: 'F',
    avatarColor: '#a855f7'
  }
];

const TOKEN_SECRET = process.env.AUTH_SECRET || 'tvcampao-secret-key-2026-v19';

function signToken(username) {
  const payload = JSON.stringify({
    u: username,
    iat: Date.now()
  });
  const b64 = Buffer.from(payload).toString('base64url');
  const sig = crypto.createHmac('sha256', TOKEN_SECRET).update(b64).digest('base64url');
  return `${b64}.${sig}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [b64, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', TOKEN_SECRET).update(b64).digest('base64url');
  if (sig !== expected) return null;
  try {
    const parsed = JSON.parse(Buffer.from(b64, 'base64url').toString('utf8'));
    return parsed && parsed.u ? parsed.u : null;
  } catch (_) {
    return null;
  }
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method === 'GET') {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.replace(/^Bearer\s+/i, '').trim();
    const username = verifyToken(token);
    if (!username) {
      return res.status(401).json({ ok: false, error: 'Sessão expirada' });
    }
    const user = USERS_DB.find(u => u.username === username);
    if (!user) {
      return res.status(401).json({ ok: false, error: 'Usuário não encontrado' });
    }
    return res.status(200).json({
      ok: true,
      user: {
        username: user.username,
        displayName: user.displayName,
        avatarLetter: user.avatarLetter,
        avatarColor: user.avatarColor
      }
    });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Método não permitido' });
  }

  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch (_) {
      body = {};
    }
  }
  body = body || {};

  const username = String(body.username || '').trim().toLowerCase();
  const password = String(body.password || '').trim();

  if (!username || !password) {
    return res.status(400).json({ ok: false, error: 'Informe usuário e senha.' });
  }

  const passHash = crypto.createHash('sha256').update(password).digest('hex');
  const found = USERS_DB.find(u => u.username === username && u.passwordHash === passHash);

  if (!found) {
    return res.status(401).json({ ok: false, error: 'Usuário ou senha incorretos.' });
  }

  const token = signToken(found.username);
  return res.status(200).json({
    ok: true,
    token,
    user: {
      username: found.username,
      displayName: found.displayName,
      avatarLetter: found.avatarLetter,
      avatarColor: found.avatarColor
    }
  });
};
