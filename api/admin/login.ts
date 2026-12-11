import crypto from 'crypto';

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function base64UrlDecode(segment: string): string {
  const b64 = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = b64.padEnd(Math.ceil(b64.length / 4) * 4, '=');
  return Buffer.from(padded, 'base64').toString('utf8');
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const h1 = crypto.createHash('sha256').update(a).digest();
  const h2 = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(h1, h2);
}

function resolveJwtSecret(expectedPassword: string): string {
  if (process.env.JWT_SECRET && process.env.JWT_SECRET.trim()) {
    return process.env.JWT_SECRET.trim();
  }
  return crypto
    .createHash('sha256')
    .update(`${expectedPassword}:efa-garde-admin-jwt`)
    .digest('hex');
}

function signJwt(payload: object, secret: string): string {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = base64UrlEncode(JSON.stringify(payload));
  const signature = base64UrlEncode(
    crypto.createHmac('sha256', secret).update(`${header}.${body}`).digest()
  );
  return `${header}.${body}.${signature}`;
}

function verifyJwt(token: string, secret: string): boolean {
  const parts = token.trim().split('.');
  if (parts.length !== 3) return false;
  const [header, body, sig] = parts;
  if (!header || !body || !sig) return false;

  const expectedSig = base64UrlEncode(
    crypto.createHmac('sha256', secret).update(`${header}.${body}`).digest()
  );
  if (!timingSafeEqualStr(sig, expectedSig)) return false;

  try {
    const parsed = JSON.parse(base64UrlDecode(body));
    const nowSec = Math.floor(Date.now() / 1000);
    if (!parsed || parsed.role !== 'super_admin' || parsed.sub !== 'super_admin') {
      return false;
    }
    if (typeof parsed.exp !== 'number' || parsed.exp <= nowSec) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const expectedEmail = String(
    process.env.SUPER_ADMIN_EMAIL ||
      process.env.VITE_SUPER_ADMIN_EMAIL ||
      ''
  )
    .trim()
    .toLowerCase();

  const expectedPassword = String(
    process.env.SUPER_ADMIN_PASSWORD ||
      process.env.VITE_SUPER_ADMIN_PASSWORD ||
      ''
  ).trim();

  if (!expectedEmail || !expectedPassword) {
    return res.status(503).json({
      success: false,
      error:
        'Configuration Super Admin manquante sur le serveur (SUPER_ADMIN_EMAIL / SUPER_ADMIN_PASSWORD).',
    });
  }

  const jwtSecret = resolveJwtSecret(expectedPassword);

  if (req.method === 'GET') {
    const authHeader = String(req.headers?.authorization || '');
    const bearer = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (!bearer || !verifyJwt(bearer, jwtSecret)) {
      return res.status(401).json({ success: false, error: 'Jeton invalide ou expiré.' });
    }
    return res.status(200).json({ success: true });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({
      success: false,
      error: 'Méthode non autorisée. Utilisez POST.',
    });
  }

  try {
    let body = req.body;
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch {
        body = {};
      }
    } else if (!body && typeof req.on === 'function') {
      const buffers: Buffer[] = [];
      for await (const chunk of req) {
        buffers.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
      }
      const raw = Buffer.concat(buffers).toString('utf-8');
      try {
        body = JSON.parse(raw);
      } catch {
        body = {};
      }
    }

    const { email, password } = body || {};
    const reqEmail = String(email || '').trim().toLowerCase();
    const reqPassword = String(password || '').trim();

    if (!reqEmail || !reqPassword) {
      return res.status(400).json({
        success: false,
        error: 'Email et mot de passe requis.',
      });
    }

    const isEmailValid = timingSafeEqualStr(reqEmail, expectedEmail);
    const isPasswordValid = timingSafeEqualStr(reqPassword, expectedPassword);

    if (!isEmailValid || !isPasswordValid) {
      return res.status(401).json({
        success: false,
        error: 'Identifiants Super Admin invalides. Accès strictement réservé.',
      });
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const tokenPayload = {
      sub: 'super_admin',
      email: reqEmail,
      role: 'super_admin',
      iat: nowSec,
      exp: nowSec + 24 * 3600,
    };

    const token = signJwt(tokenPayload, jwtSecret);

    return res.status(200).json({
      success: true,
      message: 'Authentification Super Admin réussie.',
      token,
      super_admin_token: token,
      redirect: '/#/efa-admin',
    });
  } catch {
    return res.status(500).json({
      success: false,
      error: 'Erreur interne lors de la connexion Super Admin.',
    });
  }
}
