const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const crypto = require('crypto');
const dns = require('dns').promises;
const net = require('net');
const { Pool } = require('pg');

const app = express();
const PORT = process.env.PORT || 3000;

// Ensure data, private, and uploads directories exist
const dataDir = path.join(__dirname, 'data');
const privateDir = path.join(__dirname, 'private');
const uploadsDir = path.join(__dirname, 'public', 'uploads');
if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
if (!fs.existsSync(privateDir)) fs.mkdirSync(privateDir, { recursive: true });
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });

const articlesFile = path.join(dataDir, 'articles.json');
const settingsFile = path.join(dataDir, 'settings.json');
const authFile = path.join(dataDir, 'auth.json');

// --- OPTIONAL PERMANENT POSTGRESQL STORAGE (Recommended on Render Free Tier) ---
const DATABASE_URL = (process.env.DATABASE_URL || '').trim();
let dbPool = null;
let dbReady = false;
const memStore = {
  articles: null,
  settings: null,
  auth: null
};

if (DATABASE_URL) {
  const isLocalDb = /localhost|127\.0\.0\.1/i.test(DATABASE_URL) && !/sslmode=require/i.test(DATABASE_URL);
  dbPool = new Pool({
    connectionString: DATABASE_URL,
    ssl: isLocalDb ? false : { rejectUnauthorized: false },
    max: 5,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000
  });
  dbPool.on('error', (err) => {
    console.error('[POSTGRES POOL ERROR]', err.message);
  });
}

function fileToStoreKey(file) {
  if (file === articlesFile) return 'articles';
  if (file === settingsFile) return 'settings';
  if (file === authFile) return 'auth';
  return null;
}

function getStorageMode() {
  return dbReady ? 'postgres' : 'ephemeral-json';
}

function persistKeyToDb(key, data) {
  if (!dbReady || !dbPool || !key) return;
  const serialized = JSON.stringify(data);
  dbPool.query(
    `INSERT INTO portal_kv (k, v, updated_at)
     VALUES ($1, $2, NOW())
     ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v, updated_at = NOW()`,
    [key, serialized]
  ).catch((err) => {
    console.error(`[POSTGRES WRITE ERROR] Failed to persist "${key}":`, err.message);
  });
}

async function seedUploadsToDb() {
  if (!dbReady || !dbPool) return;
  try {
    const files = fs.readdirSync(uploadsDir);
    const mimeByExt = {
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.png': 'image/png',
      '.webp': 'image/webp',
      '.gif': 'image/gif'
    };
    for (const filename of files) {
      const ext = path.extname(filename).toLowerCase();
      if (!mimeByExt[ext]) continue;
      const fullPath = path.join(uploadsDir, filename);
      if (!fs.statSync(fullPath).isFile()) continue;
      const buf = fs.readFileSync(fullPath);
      await dbPool.query(
        `INSERT INTO portal_uploads (filename, mime, data)
         VALUES ($1, $2, $3)
         ON CONFLICT (filename) DO NOTHING`,
        [filename, mimeByExt[ext], buf]
      );
    }
  } catch (err) {
    console.error('[POSTGRES SEED UPLOADS ERROR]', err.message);
  }
}

async function initDatabase() {
  if (!dbPool) return;
  try {
    await dbPool.query(`
      CREATE TABLE IF NOT EXISTS portal_kv (
        k TEXT PRIMARY KEY,
        v TEXT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await dbPool.query(`
      CREATE TABLE IF NOT EXISTS portal_uploads (
        filename TEXT PRIMARY KEY,
        mime TEXT NOT NULL,
        data BYTEA NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    const kvRes = await dbPool.query('SELECT k, v FROM portal_kv');
    const dbMap = new Map();
    for (const row of kvRes.rows) {
      try {
        dbMap.set(row.k, JSON.parse(row.v));
      } catch (e) {
        console.error(`[POSTGRES PARSE ERROR] "${row.k}":`, e.message);
      }
    }

    const seedSpecs = [
      { key: 'settings', file: settingsFile, fallback: defaultSettings },
      { key: 'articles', file: articlesFile, fallback: defaultArticles }
    ];

    for (const spec of seedSpecs) {
      if (dbMap.has(spec.key)) {
        memStore[spec.key] = dbMap.get(spec.key);
        writeJsonLocalOnly(spec.file, memStore[spec.key]);
      } else {
        const localSeed = readJsonLocalOnly(spec.file, spec.fallback);
        memStore[spec.key] = localSeed;
        await dbPool.query(
          `INSERT INTO portal_kv (k, v, updated_at) VALUES ($1, $2, NOW()) ON CONFLICT (k) DO NOTHING`,
          [spec.key, JSON.stringify(localSeed)]
        );
      }
    }

    if (dbMap.has('auth')) {
      memStore.auth = dbMap.get('auth');
      writeJsonLocalOnly(authFile, memStore.auth);
    }

    dbReady = true;
    await seedUploadsToDb();
    console.log('✅ PostgreSQL permanent storage connected! Articles, settings, and uploads are persisted across restarts & updates.');
  } catch (err) {
    dbReady = false;
    console.error('⚠️ PostgreSQL initialization failed — falling back to local JSON storage:', err.message);
  }
}

// --- AUTHENTICATION & SECURITY CONFIGURATION ---
const DEFAULT_CMS_PASSWORD = 'newsfour2026';
const AUTH_SALT = 'newsfour_cms_salt_2026';

function hashPassword(pwd) {
  return crypto.createHash('sha256').update(String(pwd) + AUTH_SALT).digest('hex');
}

// Timing-safe constant-time password comparison to block timing attacks
function verifyPassword(inputPassword, storedHash) {
  if (!inputPassword || !storedHash) return false;
  const inputHash = hashPassword(inputPassword);
  const inputBuf = Buffer.from(inputHash, 'utf8');
  const storedBuf = Buffer.from(storedHash, 'utf8');
  if (inputBuf.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(inputBuf, storedBuf);
}

function initAuth() {
  const defaultAuth = {
    passwordHash: hashPassword(process.env.CMS_PASSWORD || DEFAULT_CMS_PASSWORD),
    updatedAt: new Date().toISOString()
  };
  const current = readJson(authFile, defaultAuth);
  // If CMS_PASSWORD environment variable is configured in Render, synchronize it
  if (process.env.CMS_PASSWORD && !verifyPassword(process.env.CMS_PASSWORD, current.passwordHash)) {
    current.passwordHash = hashPassword(process.env.CMS_PASSWORD);
    current.updatedAt = new Date().toISOString();
    writeJson(authFile, current);
  }
  return current;
}

// In-memory active sessions map (token -> { createdAt, expiresAt, ip })
const activeSessions = new Map();

// --- BRUTE FORCE & RATE LIMITING DEFENSE ---
const loginAttempts = new Map(); // ip -> { count, lockedUntil }
const apiRateMap = new Map();    // ip -> { count, resetAt }

function getClientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (forwarded) {
    return String(forwarded).split(',')[0].trim();
  }
  return req.socket?.remoteAddress || req.ip || '127.0.0.1';
}

function checkLoginRateLimit(req, res, next) {
  const ip = getClientIp(req);
  const now = Date.now();
  const record = loginAttempts.get(ip) || { count: 0, lockedUntil: 0 };

  if (record.lockedUntil > now) {
    const remainingMins = Math.ceil((record.lockedUntil - now) / 60000);
    return res.status(429).json({
      error: `Security Lockout: Too many failed login attempts from this IP. Access is temporarily locked for ${remainingMins} minute(s) to protect the editorial desk.`
    });
  }
  next();
}

function recordFailedLogin(req) {
  const ip = getClientIp(req);
  const now = Date.now();
  const record = loginAttempts.get(ip) || { count: 0, lockedUntil: 0 };
  record.count += 1;
  // After 5 consecutive failed attempts, lock out for 15 minutes
  if (record.count >= 5) {
    record.lockedUntil = now + 15 * 60 * 1000;
    console.warn(`[SECURITY ALERT] IP ${ip} locked out for 15 minutes due to 5 consecutive failed login attempts.`);
  }
  loginAttempts.set(ip, record);
}

function recordSuccessfulLogin(req) {
  const ip = getClientIp(req);
  loginAttempts.delete(ip);
}

// Cleanup expired rate limiting records every 10 minutes
setInterval(() => {
  const now = Date.now();
  for (const [ip, rec] of loginAttempts.entries()) {
    if (rec.lockedUntil < now && rec.count < 5) loginAttempts.delete(ip);
  }
  for (const [ip, rec] of apiRateMap.entries()) {
    if (rec.resetAt < now) apiRateMap.delete(ip);
  }
}, 10 * 60 * 1000).unref();

function getAuthToken(req) {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.substring(7).trim();
  }
  if (req.headers['x-auth-token']) {
    return req.headers['x-auth-token'].trim();
  }
  const cookieHeader = req.headers.cookie;
  if (cookieHeader) {
    const match = cookieHeader.match(/(?:^|;\s*)cms_token=([^;]+)/);
    if (match) return decodeURIComponent(match[1]);
  }
  if (req.query && req.query.token) {
    return req.query.token.trim();
  }
  return null;
}

function isSessionValid(token) {
  if (!token) return false;
  const session = activeSessions.get(token);
  if (!session) return false;
  if (Date.now() > session.expiresAt) {
    activeSessions.delete(token);
    return false;
  }
  return true;
}

function requireAuthApi(req, res, next) {
  const token = getAuthToken(req);
  if (isSessionValid(token)) {
    return next();
  }
  return res.status(401).json({ error: 'Unauthorized. Please login to the Editorial Desk CMS.' });
}

function requireAuthPage(req, res, next) {
  const token = getAuthToken(req);
  if (isSessionValid(token)) {
    return next();
  }
  return res.redirect('/login.html');
}

// --- HTTP SECURITY HEADERS & DEFENSE ---
app.disable('x-powered-by'); // Block server profiling

app.use((req, res, next) => {
  res.setHeader('X-Frame-Options', 'SAMEORIGIN'); // Clickjacking protection
  res.setHeader('X-Content-Type-Options', 'nosniff'); // MIME sniffing protection
  res.setHeader('X-XSS-Protection', '1; mode=block'); // XSS filter protection
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  next();
});

// Middleware
app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// 🔒 Protected CMS Page Route - Physically served from /private (Never accessible via static route)
app.get(['/admin', '/admin.html'], requireAuthPage, (req, res) => {
  res.sendFile('admin.html', { root: privateDir });
});

function renderMaintenanceHtml() {
  return `<!DOCTYPE html>
<html lang="ml">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>NEWSFOUR • NEWSഫോർ — Temporarily Down</title>
  <link href="https://fonts.googleapis.com/css2?family=Noto+Sans+Malayalam:wght@500;700;800&family=Outfit:wght@600;800&display=swap" rel="stylesheet">
  <style>
    body { margin:0; min-height:100vh; display:flex; align-items:center; justify-content:center; padding:24px; background:linear-gradient(145deg,#050a30 0%,#0f172a 55%,#1f0606 100%); color:#fff; font-family:'Outfit','Noto Sans Malayalam',sans-serif; text-align:center; }
    .card { max-width:520px; width:100%; background:rgba(15,23,42,0.85); border:1px solid rgba(255,196,0,0.28); border-radius:20px; padding:40px 28px; box-shadow:0 24px 60px rgba(0,0,0,0.55); }
    .logo { width:130px; height:auto; margin-bottom:18px; border-radius:10px; }
    .pill { display:inline-block; background:#b30000; color:#ffd700; font-size:12px; font-weight:800; letter-spacing:1.2px; padding:5px 14px; border-radius:999px; margin-bottom:16px; }
    h1 { font-size:1.55rem; line-height:1.4; margin:0 0 12px; font-weight:800; }
    p { font-size:0.98rem; line-height:1.65; color:#cbd5e1; margin:0; }
  </style>
</head>
<body>
  <div class="card">
    <img src="/images/logo.png" alt="NEWSഫോർ" class="logo" onerror="this.style.display='none'">
    <div class="pill">MAINTENANCE MODE</div>
    <h1>വെബ്സൈറ്റ് താൽക്കാലികമായി നിർത്തിവെച്ചിരിക്കുന്നു</h1>
    <p>സാങ്കേതിക അപ്ഡേറ്റുകൾക്കായി പോർട്ടൽ താൽക്കാലികമായി ഡൗൺ ചെയ്തിരിക്കുകയാണ്. അല്പസമയത്തിനുള്ളിൽ തിരിച്ചെത്തുന്നതാണ്.<br><br><span style="font-size:0.85rem;color:#94a3b8;">NEWSFOUR • The People's Newsroom will be back shortly.</span></p>
  </div>
</body>
</html>`;
}

// Public Maintenance Guard: when enabled in CMS settings, public news pages show maintenance mode
app.use((req, res, next) => {
  if (req.method !== 'GET') return next();
  const p = req.path;
  const isPublicPage = p === '/' || p === '/index.html' || p === '/article' || p === '/article.html';
  if (!isPublicPage) return next();

  const currentSettings = readJson(settingsFile, defaultSettings);
  if (currentSettings.siteMaintenance && currentSettings.siteMaintenance.enabled) {
    res.status(503);
    res.setHeader('Retry-After', '300');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.send(renderMaintenanceHtml());
  }
  next();
});

function escapeHtmlMeta(str) {
  if (!str) return '';
  return String(str)
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// Serve article.html with dynamic Open Graph meta tags for WhatsApp/Social link previews
app.get(['/article', '/article.html'], (req, res) => {
  const articlePath = path.join(__dirname, 'public', 'article.html');
  fs.readFile(articlePath, 'utf8', (err, html) => {
    if (err) {
      return res.status(500).send('Error loading article page');
    }

    const articleId = req.query.id ? String(req.query.id).trim() : '';
    const articles = readJson(articlesFile, defaultArticles);
    const article = articleId ? articles.find(a => a.id === articleId) : null;

    const rawProto = req.headers['x-forwarded-proto'];
    const proto = (rawProto ? String(rawProto).split(',')[0].trim() : req.protocol) || 'https';
    const rawHost = req.headers['x-forwarded-host'];
    const host = (rawHost ? String(rawHost).split(',')[0].trim() : req.get('host')) || 'newsfour-portal.onrender.com';
    const origin = `${proto}://${host}`;

    let ogTitle = "NEWSFOUR • NEWSഫോർ | The People's Newsroom";
    let ogDesc = 'സ്വതന്ത്രവും നിഷ്പക്ഷവുമായ ജനകീയ മാധ്യമപ്രവർത്തനം. വാർത്തകൾ വേഗത്തിലും കൃത്യതയിലും ജനങ്ങളിലേക്ക് എത്തിക്കുന്നു.';
    let ogImage = `${origin}/images/logo.png`;
    let ogUrl = article ? `${origin}/article.html?id=${encodeURIComponent(article.id)}` : `${origin}${req.originalUrl}`;

    if (article) {
      ogTitle = `${article.title} | NEWSFOUR • NEWSഫോർ`;
      const fallbackDesc = (article.content || '').replace(/[#>*_`]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180);
      ogDesc = (article.excerpt || fallbackDesc || ogDesc).trim();

      if (article.imageUrl) {
        const img = String(article.imageUrl).trim();
        if (/^https?:\/\//i.test(img)) {
          ogImage = img;
        } else if (img.startsWith('/')) {
          ogImage = `${origin}${img}`;
        } else {
          ogImage = `${origin}/${img}`;
        }
      }
    }

    const metaTags = [
      `<title>${escapeHtmlMeta(ogTitle)}</title>`,
      `<meta name="description" content="${escapeHtmlMeta(ogDesc)}">`,
      `<meta property="og:type" content="${article ? 'article' : 'website'}">`,
      `<meta property="og:site_name" content="NEWSFOUR • NEWSഫോർ">`,
      `<meta property="og:title" content="${escapeHtmlMeta(ogTitle)}">`,
      `<meta property="og:description" content="${escapeHtmlMeta(ogDesc)}">`,
      `<meta property="og:image" content="${escapeHtmlMeta(ogImage)}">`,
      `<meta property="og:url" content="${escapeHtmlMeta(ogUrl)}">`,
      `<meta name="twitter:card" content="summary_large_image">`,
      `<meta name="twitter:title" content="${escapeHtmlMeta(ogTitle)}">`,
      `<meta name="twitter:description" content="${escapeHtmlMeta(ogDesc)}">`,
      `<meta name="twitter:image" content="${escapeHtmlMeta(ogImage)}">`
    ].join('\n  ');

    const finalHtml = html.replace(/<title>[\s\S]*?<\/title>/i, metaTags);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(finalHtml);
  });
});

// Serve uploaded images: try local disk first, fall back to PostgreSQL DB cache if persisted
app.get('/uploads/:filename', async (req, res, next) => {
  const safeName = path.basename(req.params.filename || '');
  if (!safeName || safeName !== req.params.filename) {
    return res.status(400).send('Invalid filename');
  }
  const localPath = path.join(uploadsDir, safeName);
  if (fs.existsSync(localPath)) {
    return res.sendFile(localPath);
  }
  if (dbReady && dbPool) {
    try {
      const result = await dbPool.query('SELECT mime, data FROM portal_uploads WHERE filename = $1', [safeName]);
      if (result.rows.length > 0) {
        const row = result.rows[0];
        try {
          fs.writeFileSync(localPath, row.data);
        } catch {}
        res.setHeader('Content-Type', row.mime || 'image/jpeg');
        res.setHeader('Cache-Control', 'public, max-age=31536000');
        return res.send(row.data);
      }
    } catch (err) {
      console.error('[POSTGRES UPLOAD READ ERROR]', err.message);
    }
  }
  return next();
});

// Serve public static assets
app.use(express.static(path.join(__dirname, 'public')));

function readJsonLocalOnly(file, defaultVal) {
  try {
    if (!fs.existsSync(file)) {
      fs.writeFileSync(file, JSON.stringify(defaultVal, null, 2), 'utf8');
      return defaultVal;
    }
    const raw = fs.readFileSync(file, 'utf8');
    return JSON.parse(raw);
  } catch (err) {
    console.error(`Error reading ${file}:`, err);
    return defaultVal;
  }
}

function writeJsonLocalOnly(file, data) {
  try {
    fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
    return true;
  } catch (err) {
    console.error(`Error writing ${file}:`, err);
    return false;
  }
}

// Helper to read/write JSON (with transparent PostgreSQL mirror when DATABASE_URL is configured)
function readJson(file, defaultVal) {
  const key = fileToStoreKey(file);
  if (key && memStore[key] !== null) {
    return memStore[key];
  }
  const parsed = readJsonLocalOnly(file, defaultVal);
  if (key && dbReady) {
    memStore[key] = parsed;
  }
  return parsed;
}

function writeJson(file, data) {
  const key = fileToStoreKey(file);
  if (key) {
    memStore[key] = data;
    persistKeyToDb(key, data);
  }
  return writeJsonLocalOnly(file, data);
}

// Hardened Multer storage for image uploads (Strict Whitelist & Cryptographic Renaming)
const ALLOWED_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);
const ALLOWED_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadsDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const safeExt = ALLOWED_EXTS.has(ext) ? ext : '.jpg';
    const safeName = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}${safeExt}`;
    cb(null, safeName);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 8 * 1024 * 1024 }, // 8MB limit
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const mime = (file.mimetype || '').toLowerCase();
    // Block dangerous extensions including .svg (can contain script tags), .html, .php, etc.
    if (!ALLOWED_EXTS.has(ext) || !ALLOWED_MIMES.has(mime)) {
      return cb(new Error('Security Block: Only safe image files (.jpg, .jpeg, .png, .webp, .gif) are allowed.'));
    }
    cb(null, true);
  }
});

// Initial seed data if file is empty
const defaultSettings = {
  portalName: 'NEWSഫോർ',
  tagline: "THE PEOPLE'S NEWSROOM",
  siteMaintenance: {
    enabled: false,
    updatedAt: new Date().toISOString()
  },
  breakingNews: {
    enabled: true,
    items: [
      {
        id: 'brk-1',
        text: 'പെരുമ്പാവൂരിൽ വാക്കുതർക്കം: മൂന്നു പേര്‍ക്ക് കുത്തേറ്റു; അസം സ്വദേശികളായ നാലുപേർ അറസ്റ്റിൽ',
        link: '/article.html?id=art-002'
      }
    ],
    updatedAt: new Date().toISOString()
  }
};

const defaultArticles = [
  {
    id: 'art-001',
    title: 'City Council Approves Landmark $45M Public Transit Expansion',
    slug: 'city-council-approves-transit-expansion',
    excerpt: 'The multi-year package will introduce rapid electric bus routes, modernize terminal hubs, and connect underserved eastern neighborhoods.',
    content: `In a historic 7-2 vote late Friday evening, the Municipal Council approved a comprehensive $45 million public transit modernization initiative aimed at overhauling regional mobility over the next four years.

The flagship investment will finance three new high-capacity electric bus rapid transit (BRT) corridors, linking suburban neighborhoods with the central hospital district and university campus.

### Community Reactions and Funding Breakdown

"This vote marks a decisive turning point for working families and students who rely on public transportation every single day," said Council President Elena Vance during the post-vote press conference. "We are cutting commute times while eliminating diesel emissions in our most congested corridors."

Federal green infrastructure grants will finance 60% of the project costs, with the remainder backed by municipal green bonds and existing transit capital reserves. No municipal property tax hikes are scheduled as part of the financing blueprint.

Construction on the first route along Grand Avenue is projected to commence early next spring, with phased testing scheduled for late 2027. Local business associations along the corridor have welcomed the decision, citing expected increases in foot traffic and economic vitality.`,
    category: 'Local News',
    author: 'Ashik Newsroom Desk',
    imageUrl: 'https://images.unsplash.com/photo-1544620347-c4fd4a3d5957?auto=format&fit=crop&w=1200&q=80',
    imageCaption: 'Electric transit buses slated for deployment along Grand Avenue starting early next year.',
    isBreaking: true,
    isLead: true,
    views: 0,
    publishedAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString()
  },
  {
    id: 'art-002',
    title: 'Downtown Waterfront District Announces Annual Summer Arts Festival',
    slug: 'downtown-waterfront-arts-festival',
    excerpt: 'Over 120 regional artists, culinary vendors, and live musicians will transform the waterfront promenade next month.',
    content: `The Downtown Cultural Alliance has officially revealed the full programming schedule for the 14th Annual Waterfront Arts & Culture Festival.

Taking place across three weekends along the scenic boardwalk, this year's lineup showcases local sculptors, painters, artisanal food makers, and more than 40 musical acts spanning jazz, indie folk, and classical quartets.

Admission will remain free for all residents, courtesy of support from regional civic foundations and local merchant sponsorships. Interactive workshops for children and families will be held every Saturday morning at the South Pier Amphitheater.`,
    category: 'Culture',
    author: 'Cultural Correspondent',
    imageUrl: 'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?auto=format&fit=crop&w=1000&q=80',
    imageCaption: 'The South Pier stage will host musical performances and community workshops throughout the festival.',
    isBreaking: false,
    isLead: false,
    views: 0,
    publishedAt: new Date(Date.now() - 5 * 60 * 60 * 1000).toISOString()
  },
  {
    id: 'art-003',
    title: 'Metro United Clinches Division Title in Thrilling Extra-Time Comeback',
    slug: 'metro-united-clinches-division-title',
    excerpt: 'Striker Marcus Vance scored a stunning 94th-minute volley to seal a 2-1 victory before a sold-out home crowd of 18,000.',
    content: `In one of the most dramatic finishes in club history, Metro United captured the regional division crown on Saturday afternoon, overcoming a 1-0 deficit with two unanswered goals in the closing ten minutes.

With playoff seeding on the line, substitute winger Tariq Gomez leveled the score in the 83rd minute with a curling header. Ten minutes later, in the fourth minute of stoppage time, striker Marcus Vance unleashed a sublime 20-yard volley that sent the 18,000 fans inside Riverfront Stadium into delirium.

"We never stopped believing," Vance said while celebrating on the pitch. "The energy in this stadium carried us across the finish line." Metro United will host the quarter-final matchup next Saturday.`,
    category: 'Sports',
    author: 'Sports Desk',
    imageUrl: 'https://images.unsplash.com/photo-1508098682722-e99c43a406b2?auto=format&fit=crop&w=1000&q=80',
    imageCaption: 'Fans celebrating at Riverfront Stadium as Metro United lifts the regional trophy.',
    isBreaking: false,
    isLead: false,
    views: 0,
    publishedAt: new Date(Date.now() - 9 * 60 * 60 * 1000).toISOString()
  },
  {
    id: 'art-004',
    title: 'Local High Tech Incubator Launches $2.5M Seed Fund for Regional Startups',
    slug: 'tech-incubator-seed-fund-startups',
    excerpt: 'The initiative specifically targets clean energy, agricultural technology, and healthcare innovation within the region.',
    content: `Aspiring innovators and small business founders in the metropolitan region will soon have access to new early-stage capital thanks to a $2.5 million venture development fund unveiled on Thursday.

The Innovation Nexus, headquartered in the restored Millwork District, announced that grants ranging from $25,000 to $100,000 will be paired with mentorship from veteran business leaders and access to laboratory facilities.

Applications for the inaugural cohort open next Monday, with selection panels emphasizing sustainable solutions tailored to local community needs.`,
    category: 'Business',
    author: 'Business Reporter',
    imageUrl: 'https://images.unsplash.com/photo-1519389950473-47ba0277781c?auto=format&fit=crop&w=1000&q=80',
    imageCaption: 'Entrepreneurs collaborating inside the Innovation Nexus laboratory space.',
    isBreaking: false,
    isLead: false,
    views: 0,
    publishedAt: new Date(Date.now() - 14 * 60 * 60 * 1000).toISOString()
  },
  {
    id: 'art-005',
    title: 'Weather Alert: Heavy Autumn Rains Expected Through Sunday Evening',
    slug: 'weather-alert-heavy-autumn-rains',
    excerpt: 'Regional meteorological service forecasts up to 3 inches of rainfall, urging drivers to exercise caution on low-lying roadways.',
    content: `A slow-moving coastal pressure system will bring sustained rainfall and gusty winds to the valley through the remainder of the weekend.

Public works crews have cleared storm drains across key arterial intersections, and sandbag distribution centers are operational at the central fire depot. Commuters are advised to monitor road condition updates and allow extra travel time during evening hours.`,
    category: 'Local News',
    author: 'Metro Weather Bureau',
    imageUrl: 'https://images.unsplash.com/photo-1515694346937-94d85e41e6f0?auto=format&fit=crop&w=1000&q=80',
    imageCaption: 'Commuters navigating rainfall in the central district on Saturday.',
    isBreaking: true,
    isLead: false,
    views: 0,
    publishedAt: new Date(Date.now() - 1 * 60 * 60 * 1000).toISOString()
  }
];

// Data files are initialized cleanly inside the startup block after initDatabase()

// --- REST API ROUTES ---

// 0. AUTHENTICATION ENDPOINTS (Guarded by Brute-Force Rate Limiting & Timing-Safe Hashing)
app.post('/api/auth/login', checkLoginRateLimit, (req, res) => {
  const { password } = req.body;
  if (!password || typeof password !== 'string') {
    return res.status(400).json({ error: 'Password is required.' });
  }

  const authData = initAuth();
  const trimmed = password.trim();
  const isMatch = verifyPassword(trimmed, authData.passwordHash);

  if (!isMatch) {
    recordFailedLogin(req);
    // Artificial 300ms delay to frustrate automated brute-force scripts
    return setTimeout(() => {
      res.status(401).json({ error: 'Incorrect password. Access denied.' });
    }, 300);
  }

  // Clear any failed attempts on success
  recordSuccessfulLogin(req);

  const token = crypto.randomBytes(32).toString('hex');
  const maxAgeMs = 7 * 24 * 60 * 60 * 1000; // 7 days
  activeSessions.set(token, {
    createdAt: Date.now(),
    expiresAt: Date.now() + maxAgeMs,
    ip: getClientIp(req)
  });

  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const cookieFlags = [
    `cms_token=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.floor(maxAgeMs / 1000)}`,
    isHttps ? 'Secure' : ''
  ].filter(Boolean).join('; ');

  res.setHeader('Set-Cookie', cookieFlags);
  res.json({ success: true, token, message: 'Logged in successfully.' });
});

app.get('/api/auth/check', (req, res) => {
  const token = getAuthToken(req);
  const valid = isSessionValid(token);
  res.json({ authenticated: valid });
});

app.post('/api/auth/logout', (req, res) => {
  const token = getAuthToken(req);
  if (token) activeSessions.delete(token);
  res.setHeader('Set-Cookie', 'cms_token=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT');
  res.json({ success: true, message: 'Logged out successfully.' });
});

app.post('/api/auth/change-password', requireAuthApi, (req, res) => {
  const { currentPassword, newPassword } = req.body;
  if (!currentPassword || !newPassword) {
    return res.status(400).json({ error: 'Current password and new password are required.' });
  }
  if (typeof newPassword !== 'string' || newPassword.trim().length < 6) {
    return res.status(400).json({ error: 'New password must be at least 6 characters long for security.' });
  }

  const authData = initAuth();
  if (!verifyPassword(currentPassword.trim(), authData.passwordHash)) {
    return res.status(400).json({ error: 'Current password is incorrect.' });
  }

  authData.passwordHash = hashPassword(newPassword.trim());
  authData.updatedAt = new Date().toISOString();
  writeJson(authFile, authData);

  // 🔒 Security best-practice: Revoke ALL existing active sessions everywhere upon password change
  activeSessions.clear();

  res.json({ success: true, message: 'Password updated successfully! All active sessions have been refreshed.' });
});

// 1. Get Portal Settings & Breaking News Alert
app.get('/api/settings', (req, res) => {
  const settings = readJson(settingsFile, defaultSettings);
  const articles = readJson(articlesFile, defaultArticles);
  res.json({
    ...settings,
    cmsCapabilities: {
      maintenanceGuard: true,
      reporterRemoved: true,
      storageMode: getStorageMode(),
      articlesCount: Array.isArray(articles) ? articles.length : 0
    }
  });
});

// 2. Update Portal Settings (e.g., Breaking news ticker, Top 4 boxes & Site Maintenance) - PROTECTED
app.post('/api/settings', requireAuthApi, (req, res) => {
  const current = readJson(settingsFile, defaultSettings);
  const incomingBreaking = req.body.breakingNews || {};
  const incomingMaint = req.body.siteMaintenance;
  const cleanIncoming = { ...req.body };
  delete cleanIncoming.cmsCapabilities;
  const updated = {
    ...current,
    ...cleanIncoming,
    siteMaintenance: incomingMaint !== undefined
      ? {
          ...(current.siteMaintenance || {}),
          ...incomingMaint,
          enabled: Boolean(incomingMaint.enabled),
          updatedAt: new Date().toISOString()
        }
      : (current.siteMaintenance || { enabled: false }),
    breakingNews: {
      ...current.breakingNews,
      ...incomingBreaking,
      items: incomingBreaking.items !== undefined ? incomingBreaking.items : (current.breakingNews?.items || []),
      updatedAt: new Date().toISOString()
    }
  };
  writeJson(settingsFile, updated);
  const articles = readJson(articlesFile, defaultArticles);
  res.json({
    success: true,
    settings: {
      ...updated,
      cmsCapabilities: {
        maintenanceGuard: true,
        reporterRemoved: true,
        storageMode: getStorageMode(),
        articlesCount: Array.isArray(articles) ? articles.length : 0
      }
    }
  });
});

function recordHourlyView(article, nowMs = Date.now()) {
  if (!article || typeof article !== 'object') return;
  if (!article.viewsByHour || typeof article.viewsByHour !== 'object') {
    article.viewsByHour = {};
  }
  const hourKey = new Date(nowMs).toISOString().slice(0, 13);
  article.viewsByHour[hourKey] = (Number(article.viewsByHour[hourKey]) || 0) + 1;

  // Prune buckets older than 48 hours to keep storage compact
  const pruneBefore = nowMs - 48 * 3600 * 1000;
  for (const key of Object.keys(article.viewsByHour)) {
    const ts = Date.parse(`${key}:00:00.000Z`);
    if (Number.isNaN(ts) || ts < pruneBefore) {
      delete article.viewsByHour[key];
    }
  }
}

function computeViews24h(article, nowMs = Date.now()) {
  const buckets = article?.viewsByHour;
  if (!buckets || typeof buckets !== 'object') return 0;
  const cutoff = nowMs - 24 * 3600 * 1000;
  let total = 0;
  for (const [key, count] of Object.entries(buckets)) {
    const ts = Date.parse(`${key}:00:00.000Z`);
    if (!Number.isNaN(ts) && ts >= cutoff && ts <= nowMs + 3600 * 1000) {
      total += Number(count) || 0;
    }
  }
  return total;
}

// 3. Get Articles (with filters + rolling 24h read count)
app.get('/api/articles', (req, res) => {
  const articles = readJson(articlesFile, defaultArticles);
  const { category, search, breaking, lead } = req.query;

  let filtered = [...articles];

  if (category && category !== 'All') {
    filtered = filtered.filter(a => a.category.toLowerCase() === category.toLowerCase());
  }

  if (breaking === 'true') {
    filtered = filtered.filter(a => a.isBreaking);
  }

  if (lead === 'true') {
    filtered = filtered.filter(a => a.isLead);
  }

  if (search) {
    const q = search.toLowerCase();
    filtered = filtered.filter(a =>
      a.title.toLowerCase().includes(q) ||
      a.excerpt.toLowerCase().includes(q) ||
      (a.content && a.content.toLowerCase().includes(q))
    );
  }

  // Sort by publishedAt descending and enrich with rolling 24h reads
  filtered.sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt));
  const nowMs = Date.now();
  const enriched = filtered.map(a => ({
    ...a,
    views24h: computeViews24h(a, nowMs)
  }));

  res.json(enriched);
});

// 4. Get Single Article by ID & increment view count (with session deduplication)
app.get('/api/articles/:id', (req, res) => {
  const articles = readJson(articlesFile, defaultArticles);
  const article = articles.find(a => a.id === req.params.id);

  if (!article) {
    return res.status(404).json({ error: 'Article not found' });
  }

  // Increment view count unless explicitly bypassed (e.g. preview or refresh within same session)
  const isBypassed = req.query.noview === '1' || req.query.noview === 'true';
  if (!isBypassed) {
    article.views = (article.views || 0) + 1;
    recordHourlyView(article);
    writeJson(articlesFile, articles);
  }

  res.json({
    ...article,
    views24h: computeViews24h(article)
  });
});

// 5. Create / Publish New Article (Post & Publish) - PROTECTED
app.post('/api/articles', requireAuthApi, (req, res) => {
  const {
    title,
    category,
    content,
    excerpt,
    author,
    imageUrl,
    imageCaption,
    isBreaking,
    isLead
  } = req.body;

  function cleanInput(val, maxLen = 1000) {
    if (typeof val !== 'string') return '';
    return val.replace(/\0/g, '').trim().slice(0, maxLen);
  }

  const cleanTitle = cleanInput(title, 350);
  const cleanContent = cleanInput(content, 150000);
  const cleanCategory = cleanInput(category, 60) || 'കേരളം';
  const cleanAuthor = cleanInput(author, 120);
  const cleanImageUrl = cleanInput(imageUrl, 1500);
  const cleanCaption = cleanInput(imageCaption, 400);

  if (!cleanTitle || !cleanContent) {
    return res.status(400).json({ error: 'Title and Content are required.' });
  }

  const articles = readJson(articlesFile, defaultArticles);

  // If marked as lead, unpin previous lead
  if (isLead) {
    articles.forEach(a => { a.isLead = false; });
  }

  // Compute excerpt if not provided (first 180 chars)
  const computedExcerpt = excerpt && typeof excerpt === 'string' && excerpt.trim()
    ? cleanInput(excerpt, 300)
    : cleanContent.replace(/###|##|#|\*\*|\*|_|\[.*?\]\(.*?\)/g, '').slice(0, 180).trim() + '...';

  const newArticle = {
    id: `art-${crypto.randomUUID().slice(0, 8)}`,
    title: cleanTitle,
    slug: cleanTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, ''),
    category: cleanCategory,
    author: cleanAuthor,
    imageUrl: cleanImageUrl || 'https://images.unsplash.com/photo-1585829365295-ab7cd400c167?auto=format&fit=crop&w=1000&q=80',
    imageCaption: cleanCaption,
    excerpt: computedExcerpt,
    content: cleanContent,
    isBreaking: Boolean(isBreaking),
    isLead: Boolean(isLead),
    views: 0,
    publishedAt: new Date().toISOString()
  };

  articles.unshift(newArticle);
  writeJson(articlesFile, articles);

  // If breaking news is checked, also update the top breaking banner automatically!
  if (isBreaking) {
    const settings = readJson(settingsFile, defaultSettings);
    if (!settings.breakingNews) settings.breakingNews = { enabled: true, items: [] };
    if (!Array.isArray(settings.breakingNews.items)) {
      settings.breakingNews.items = settings.breakingNews.text
        ? [{ id: 'brk-legacy', text: settings.breakingNews.text, link: settings.breakingNews.link || '' }]
        : [];
    }
    // Prepend to breaking items
    settings.breakingNews.items.unshift({
      id: `brk-${crypto.randomUUID().slice(0, 8)}`,
      text: newArticle.title,
      link: `/article.html?id=${newArticle.id}`
    });
    // Keep max 10 items
    settings.breakingNews.items = settings.breakingNews.items.slice(0, 10);
    settings.breakingNews.enabled = true;
    settings.breakingNews.updatedAt = new Date().toISOString();
    writeJson(settingsFile, settings);
  }

  res.status(201).json({ success: true, article: newArticle });
});

// 5.5 Update / Edit Existing Article - PROTECTED
app.put('/api/articles/:id', requireAuthApi, (req, res) => {
  const {
    title,
    category,
    content,
    excerpt,
    author,
    imageUrl,
    imageCaption,
    isBreaking,
    isLead
  } = req.body;

  function cleanInput(val, maxLen = 1000) {
    if (typeof val !== 'string') return '';
    return val.replace(/\0/g, '').trim().slice(0, maxLen);
  }

  const cleanTitle = cleanInput(title, 350);
  const cleanContent = cleanInput(content, 150000);
  const cleanCategory = cleanInput(category, 60);
  const cleanAuthor = cleanInput(author, 120);
  const cleanImageUrl = cleanInput(imageUrl, 1500);
  const cleanCaption = cleanInput(imageCaption, 400);

  if (!cleanTitle || !cleanContent) {
    return res.status(400).json({ error: 'Title and Content are required.' });
  }

  const articles = readJson(articlesFile, defaultArticles);
  const index = articles.findIndex(a => a.id === req.params.id);

  if (index === -1) {
    return res.status(404).json({ error: 'Article not found.' });
  }

  // If marked as lead, unpin other leads
  if (isLead) {
    articles.forEach(a => {
      if (a.id !== req.params.id) a.isLead = false;
    });
  }

  const computedExcerpt = excerpt && typeof excerpt === 'string' && excerpt.trim()
    ? cleanInput(excerpt, 300)
    : cleanContent.replace(/###|##|#|\*\*|\*|_|\[.*?\]\(.*?\)/g, '').slice(0, 180).trim() + '...';

  articles[index] = {
    ...articles[index],
    title: cleanTitle,
    slug: cleanTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, ''),
    category: cleanCategory || articles[index].category,
    author: cleanAuthor || articles[index].author,
    imageUrl: cleanImageUrl || articles[index].imageUrl,
    imageCaption: cleanCaption !== undefined ? cleanCaption : articles[index].imageCaption,
    excerpt: computedExcerpt,
    content: content.trim(),
    isBreaking: Boolean(isBreaking),
    isLead: Boolean(isLead),
    updatedAt: new Date().toISOString()
  };

  writeJson(articlesFile, articles);

  // If breaking flag changed/updated, reflect in settings
  if (isBreaking) {
    const settings = readJson(settingsFile, defaultSettings);
    if (!settings.breakingNews) settings.breakingNews = { enabled: true, items: [] };
    if (!Array.isArray(settings.breakingNews.items)) settings.breakingNews.items = [];
    
    // Check if already in breaking items
    const existingIdx = settings.breakingNews.items.findIndex(item => item.link && item.link.includes(req.params.id));
    if (existingIdx !== -1) {
      settings.breakingNews.items[existingIdx].text = articles[index].title;
    } else {
      settings.breakingNews.items.unshift({
        id: `brk-${crypto.randomUUID().slice(0, 8)}`,
        text: articles[index].title,
        link: `/article.html?id=${articles[index].id}`
      });
    }
    settings.breakingNews.enabled = true;
    settings.breakingNews.updatedAt = new Date().toISOString();
    writeJson(settingsFile, settings);
  }

  res.json({ success: true, article: articles[index] });
});

// 6. Delete Article - PROTECTED
app.delete('/api/articles/:id', requireAuthApi, (req, res) => {
  let articles = readJson(articlesFile, defaultArticles);
  const exists = articles.some(a => a.id === req.params.id);

  if (!exists) {
    return res.status(404).json({ error: 'Article not found' });
  }

  articles = articles.filter(a => a.id !== req.params.id);
  writeJson(articlesFile, articles);

  res.json({ success: true, message: 'Article deleted successfully.' });
});

// 6b. Reset Article Views (Single article or all articles) - PROTECTED
app.post('/api/admin/reset-views', requireAuthApi, (req, res) => {
  const { articleId } = req.body || {};
  let articles = readJson(articlesFile, defaultArticles);

  if (articleId) {
    const art = articles.find(a => a.id === articleId);
    if (!art) {
      return res.status(404).json({ error: 'Article not found' });
    }
    art.views = 0;
    writeJson(articlesFile, articles);
    return res.json({ success: true, message: `View counter reset to 0 for "${art.title}"`, articleId });
  }

  // Reset all articles to 0 views
  articles.forEach(a => {
    a.views = 0;
  });
  writeJson(articlesFile, articles);
  return res.json({ success: true, message: 'All article view counters successfully reset to 0!' });
});

// 7. Image Upload Endpoint - PROTECTED
app.post('/api/upload', requireAuthApi, upload.single('image'), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'No image uploaded' });
  }
  const fileUrl = `/uploads/${req.file.filename}`;
  if (dbReady && dbPool) {
    try {
      const buf = fs.readFileSync(req.file.path);
      await dbPool.query(
        `INSERT INTO portal_uploads (filename, mime, data)
         VALUES ($1, $2, $3)
         ON CONFLICT (filename) DO UPDATE SET mime = EXCLUDED.mime, data = EXCLUDED.data`,
        [req.file.filename, req.file.mimetype || 'image/jpeg', buf]
      );
    } catch (err) {
      console.error('[POSTGRES UPLOAD WRITE ERROR]', err.message);
    }
  }
  res.json({ success: true, url: fileUrl });
});

// --- 8. STANDALONE CMS HELPERS: URL EXTRACTOR & 5-PHOTO FINDER (PROTECTED) ---
function isPrivateIpAddr(ip) {
  if (net.isIPv4(ip)) {
    const p = ip.split('.').map(Number);
    if (p[0] === 10 || p[0] === 127 || p[0] === 0) return true;
    if (p[0] === 169 && p[1] === 254) return true;
    if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true;
    if (p[0] === 192 && p[1] === 168) return true;
    if (p[0] === 100 && p[1] >= 64 && p[1] <= 127) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    return lower === '::1' || lower === '::' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80:');
  }
  return true;
}

async function assertSafePublicHttpUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    throw new Error('ദയവായി സാധുവായ ഒരു വെബ്സൈറ്റ് ലിങ്ക് നൽകുക (ഉദാ: https://...).');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('http അല്ലെങ്കിൽ https ലിങ്കുകൾ മാത്രമേ അനുവദിക്കൂ.');
  }
  const host = parsed.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal') || (net.isIP(host) !== 0 && isPrivateIpAddr(host))) {
    throw new Error('ഈ ലോക്കൽ/പ്രൈവറ്റ് അഡ്രസ്സ് ആക്‌സസ് ചെയ്യാൻ കഴിയില്ല.');
  }
  try {
    const resolved = await dns.lookup(host, { all: true });
    if (!resolved.length || resolved.some(r => isPrivateIpAddr(r.address))) {
      throw new Error('സുരക്ഷാ കാരണങ്ങളാൽ ഈ ലിങ്ക് തുറക്കാൻ കഴിയില്ല.');
    }
  } catch (err) {
    if (err && err.message && err.message.includes('സുരക്ഷാ')) throw err;
    throw new Error('വെബ്സൈറ്റ് കണ്ടെത്താനായില്ല. ലിങ്ക് ശരിയാണോ എന്ന് പരിശോധിക്കുക.');
  }
  return parsed;
}

function decodeHtmlEntities(input) {
  return String(input || '')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;/gi, "'")
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&rsquo;|&lsquo;/gi, "'")
    .replace(/&rdquo;|&ldquo;/gi, '"');
}

function stripHtmlTags(html) {
  return decodeHtmlEntities(String(html || '').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function extractMetaTag(html, key) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const patterns = [
    new RegExp(`<meta[^>]+(?:property|name)=["']${escaped}["'][^>]+content=["']([^"']+)["'][^>]*>`, 'i'),
    new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${escaped}["'][^>]*>`, 'i')
  ];
  for (const re of patterns) {
    const m = html.match(re);
    if (m && m[1]) return stripHtmlTags(m[1]);
  }
  return '';
}

function findNewsArticleJsonLd(node) {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findNewsArticleJsonLd(item);
      if (found) return found;
    }
    return null;
  }
  const typeVal = String(node['@type'] || '');
  if (/NewsArticle|Article|ReportageNewsArticle|BlogPosting/i.test(typeVal) && (typeof node.articleBody === 'string' || typeof node.headline === 'string')) {
    return {
      headline: typeof node.headline === 'string' ? node.headline : '',
      articleBody: typeof node.articleBody === 'string' ? node.articleBody : '',
      description: typeof node.description === 'string' ? node.description : ''
    };
  }
  if (Array.isArray(node['@graph'])) {
    return findNewsArticleJsonLd(node['@graph']);
  }
  return null;
}

function extractJsonLdNews(html) {
  const matches = html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
  for (const m of matches) {
    try {
      const parsed = JSON.parse(m[1].trim());
      const found = findNewsArticleJsonLd(parsed);
      if (found && (found.articleBody || found.headline)) {
        return {
          headline: decodeHtmlEntities(found.headline || '').trim(),
          body: decodeHtmlEntities(found.articleBody || '').replace(/\r\n/g, '\n').trim(),
          description: decodeHtmlEntities(found.description || '').trim()
        };
      }
    } catch {}
  }
  return null;
}

function cleanPortalBoilerplateText(text) {
  return String(text || '')
    .split(/\n+/)
    .map(p => p.trim())
    .filter(p => {
      if (!p || p.length < 18) return false;
      if (/^(Content Highlights:|Published:|Updated:|Also Read:|Read More:|Watch Video)/i.test(p)) return false;
      if (/^(all rights reserved|copyright|subscribe|sign in|log in|advertisement|follow us|share this|cookie policy|privacy policy)/i.test(p)) return false;
      if (/വാര്‍ത്തകളോടു പ്രതികരിക്കുന്നവര്‍|മംഗ്ലീഷ് ഒഴിവാക്കുക|മാതൃഭൂമിയുടേതല്ല|മനോരമയുടേതല്ല/i.test(p)) return false;
      return true;
    })
    .join('\n\n')
    .trim();
}

function extractParagraphsList(html) {
  const articleMatch =
    (html.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i) || [])[1] ||
    (html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i) || [])[1] ||
    html;

  const cleaned = articleMatch.replace(/<(script|style|noscript|nav|header|footer|aside|form|svg|iframe)[^>]*>[\s\S]*?<\/\1>/gi, ' ');
  const paragraphs = [];
  const seen = new Set();

  for (const m of cleaned.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)) {
    const t = stripHtmlTags(m[1]);
    if (t.length >= 28 && !seen.has(t)) {
      seen.add(t);
      paragraphs.push(t);
    }
  }
  if (paragraphs.length < 2 && articleMatch !== html) {
    const fullClean = html.replace(/<(script|style|noscript|nav|header|footer|aside|form|svg|iframe)[^>]*>[\s\S]*?<\/\1>/gi, ' ');
    for (const m of fullClean.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)) {
      const t = stripHtmlTags(m[1]);
      if (t.length >= 28 && !seen.has(t)) {
        seen.add(t);
        paragraphs.push(t);
      }
    }
  }
  return cleanPortalBoilerplateText(paragraphs.slice(0, 22).join('\n\n'));
}

async function freeGoogleTranslateText(text, targetLang = 'ml') {
  const clean = String(text || '').trim();
  if (!clean) return '';
  const chunks = [];
  let cur = '';
  for (const part of clean.split(/\n{2,}|(?<=[.!?।])\s+/)) {
    if ((cur + '\n' + part).length > 1400 && cur) {
      chunks.push(cur);
      cur = part;
    } else {
      cur = cur ? `${cur}\n\n${part}` : part;
    }
  }
  if (cur) chunks.push(cur);

  const out = [];
  for (const chunk of chunks.slice(0, 6)) {
    try {
      const u = new URL('https://translate.googleapis.com/translate_a/single');
      u.searchParams.set('client', 'gtx');
      u.searchParams.set('sl', 'auto');
      u.searchParams.set('tl', targetLang);
      u.searchParams.set('dt', 't');
      u.searchParams.set('q', chunk);
      const r = await fetch(u.toString(), { signal: AbortSignal.timeout(8000) });
      if (!r.ok) {
        out.push(chunk);
        continue;
      }
      const data = await r.json();
      const translated = Array.isArray(data?.[0]) ? data[0].map(seg => seg?.[0] || '').join('') : '';
      out.push(translated || chunk);
    } catch {
      out.push(chunk);
    }
  }
  return out.join('\n\n').trim();
}

function guessPortalCategoryFromNews(urlStr, text) {
  const u = String(urlStr || '').toLowerCase();
  const t = String(text || '').toLowerCase();
  if (/\/crime\b|murder|kidnap|arrest|police|തട്ടിക്കൊണ്ടു|അറസ്റ്റ്|കൊലപാതകം|കേസ്|പോലീസ്/i.test(`${u} ${t}`)) return 'CRIME';
  if (/\/pravasi\b|\/gulf\b|nri|dubai|uae|saudi|qatar|oman|kuwait|bahrain|പ്രവാസി|ദുബായ്|ഗൾഫ്|വിമാന/i.test(`${u} ${t}`)) return 'GULF';
  if (/\/world\b|\/international\b|israel|iran|russia|ukraine|usa|trump|un\b|ഗാസ|ഇറാൻ|ഇസ്രയേൽ|അമേരിക്ക/i.test(`${u} ${t}`)) return 'INTERNATIONAL';
  if (/\/sports\b|cricket|football|fifa|olympic|ipl|ക്രിക്കറ്റ്|ഫുട്ബോൾ|സന്തോഷ്|സഞ്ജു|കായികം/i.test(`${u} ${t}`)) return 'SPORTS';
  if (/\/business\b|sensex|nifty|economy|gold price|bank|ബിസിനസ്|ഓഹരി|സ്വർണ്ണവില/i.test(`${u} ${t}`)) return 'BUSINESS';
  if (/\/entertainment\b|\/movies\b|cinema|actor|mohanlal|mammootty|സിനിമ|താരം|മോഹൻലാൽ/i.test(`${u} ${t}`)) return 'ENTERTAINMENT';
  if (/\/india\b|\/national\b|delhi|parliament|modi|ലോക്സഭ|ഡൽഹി|കേന്ദ്രം|പ്രധാനമന്ത്രി/i.test(`${u} ${t}`)) return 'NATIONAL';
  return 'KERALA';
}

const WIKI_SEARCH_HEADERS = {
  'User-Agent': 'NewsFourPortal/1.0 (https://newsfour-portal.onrender.com; draftnewsportal@gmail.com)',
  Accept: 'application/json'
};

function isUsableBitmapPhotoUrl(url, mime) {
  if (!url) return false;
  if (mime && !/^image\/(jpeg|jpg|png|webp)$/i.test(mime)) return false;
  return !/\.(svg|pdf|ogg|ogv|webm|mp3|wav|tif|tiff)(\?|$)/i.test(String(url).toLowerCase());
}

async function buildEnglishImageKeywords(rawTopic) {
  let base = String(rawTopic || '').trim();
  if (/[\u0D00-\u0D7F]/.test(base)) {
    base = await freeGoogleTranslateText(base.slice(0, 250), 'en');
  }
  const stop = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'over', 'after', 'amid', 'news', 'latest', 'report', 'breaking', 'kerala']);
  const words = base
    .replace(/[^a-zA-Z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length > 1 && !stop.has(w.toLowerCase()));
  return (words.slice(0, 6).join(' ') || base.slice(0, 60)).trim();
}

async function queryWikiOnce(englishQuery, pushItem) {
  try {
    const wpUrl = new URL('https://en.wikipedia.org/w/api.php');
    wpUrl.searchParams.set('action', 'query');
    wpUrl.searchParams.set('format', 'json');
    wpUrl.searchParams.set('generator', 'search');
    wpUrl.searchParams.set('gsrsearch', englishQuery);
    wpUrl.searchParams.set('gsrlimit', '6');
    wpUrl.searchParams.set('prop', 'pageimages');
    wpUrl.searchParams.set('piprop', 'thumbnail|original');
    wpUrl.searchParams.set('pithumbsize', '1000');
    const wpRes = await fetch(wpUrl.toString(), { headers: WIKI_SEARCH_HEADERS, signal: AbortSignal.timeout(8000) });
    if (wpRes.ok) {
      const wpData = await wpRes.json();
      const pages = wpData?.query?.pages ? Object.values(wpData.query.pages) : [];
      for (const p of pages) {
        if (p?.thumbnail?.source) {
          pushItem({
            id: `wp-${p.pageid || Date.now()}`,
            title: p.title || englishQuery,
            thumbUrl: p.thumbnail.source,
            fullUrl: p.original?.source || p.thumbnail.source,
            source: 'wikipedia'
          });
        }
      }
    }
  } catch {}

  try {
    const wcUrl = new URL('https://commons.wikimedia.org/w/api.php');
    wcUrl.searchParams.set('action', 'query');
    wcUrl.searchParams.set('format', 'json');
    wcUrl.searchParams.set('generator', 'search');
    wcUrl.searchParams.set('gsrnamespace', '6');
    wcUrl.searchParams.set('gsrsearch', `${englishQuery} filetype:bitmap`);
    wcUrl.searchParams.set('gsrlimit', '8');
    wcUrl.searchParams.set('prop', 'imageinfo');
    wcUrl.searchParams.set('iiprop', 'url|mime');
    wcUrl.searchParams.set('iiurlwidth', '1000');
    const wcRes = await fetch(wcUrl.toString(), { headers: WIKI_SEARCH_HEADERS, signal: AbortSignal.timeout(8000) });
    if (wcRes.ok) {
      const wcData = await wcRes.json();
      const pages = wcData?.query?.pages ? Object.values(wcData.query.pages) : [];
      for (const p of pages) {
        const info = p?.imageinfo?.[0];
        if (info?.url) {
          pushItem({
            id: `wc-${p.pageid || Date.now()}`,
            title: String(p.title || englishQuery).replace(/^File:/, '').replace(/\.[^.]+$/, ''),
            thumbUrl: info.thumburl || info.url,
            fullUrl: info.url,
            mime: info.mime,
            source: 'wikimedia'
          });
        }
      }
    }
  } catch {}
}

async function searchWikiAndCommonsImages(englishQuery, limit = 5) {
  const results = [];
  const seen = new Set();
  const pushItem = (item) => {
    const key = String(item.fullUrl || '').split('?')[0];
    if (!key || seen.has(key) || !isUsableBitmapPhotoUrl(item.fullUrl, item.mime)) return;
    seen.add(key);
    results.push({
      id: item.id,
      title: item.title,
      thumbUrl: item.thumbUrl || item.fullUrl,
      fullUrl: item.fullUrl,
      source: item.source
    });
  };

  await queryWikiOnce(englishQuery, pushItem);
  if (results.length < limit) {
    const tokens = englishQuery.split(/\s+/).filter(Boolean);
    if (tokens.length > 2) {
      await queryWikiOnce(tokens.slice(0, 2).join(' '), pushItem);
    }
    if (results.length < limit && tokens.length > 1) {
      await queryWikiOnce(tokens[tokens.length - 1], pushItem);
    }
  }

  return results.slice(0, limit);
}

app.post('/api/cms/extract-url', requireAuthApi, async (req, res) => {
  try {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    const parsedUrl = await assertSafePublicHttpUrl(rawUrl);

    const response = await fetch(parsedUrl.toString(), {
      method: 'GET',
      redirect: 'follow',
      signal: AbortSignal.timeout(12000),
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'ml-IN,ml;q=0.9,en-US;q=0.8,en;q=0.7'
      }
    });

    if (response.headers.get('cf-mitigated') || response.status === 403 || response.status === 429) {
      return res.status(422).json({ error: 'ഈ വെബ്സൈറ്റ് ഓട്ടോമാറ്റിക് റീഡിംഗ് ബ്ലോക്ക് ചെയ്തിരിക്കുന്നു (Anti-bot / Paywall). വാർത്ത കോപ്പി ചെയ്ത് താഴെ പേസ്റ്റ് ചെയ്യുക.' });
    }
    if (!response.ok) {
      return res.status(422).json({ error: `വെബ്സൈറ്റ് തുറക്കാൻ കഴിഞ്ഞില്ല (HTTP ${response.status}).` });
    }

    const html = await response.text();
    if ((response.status === 202 || html.length < 35000) && /Just a moment\.\.\.|cf-turnstile|g-recaptcha|hcaptcha|AwsWafIntegration|__cf_chl_|datadome/i.test(html)) {
      return res.status(422).json({ error: 'ഈ വെബ്സൈറ്റിൽ Bot Protection ഉള്ളതിനാൽ നേരിട്ട് എടുക്കാൻ കഴിഞ്ഞില്ല. വാർത്ത കോപ്പി ചെയ്ത് പേസ്റ്റ് ചെയ്യുക.' });
    }

    const ogTitle =
      extractMetaTag(html, 'og:title') ||
      extractMetaTag(html, 'twitter:title') ||
      stripHtmlTags((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '');
    const metaDesc = extractMetaTag(html, 'og:description') || extractMetaTag(html, 'description');
    const jsonLd = extractJsonLdNews(html);
    const htmlBody = extractParagraphsList(html);

    let title = (jsonLd?.headline || ogTitle || '').trim();
    if (title.includes('|')) {
      title = title.split('|')[0].trim();
    }
    let content = '';
    if (jsonLd?.body && jsonLd.body.length >= 160) {
      content = cleanPortalBoilerplateText(jsonLd.body);
    } else if (htmlBody) {
      content = htmlBody;
    } else if (metaDesc) {
      content = cleanPortalBoilerplateText(metaDesc);
    }

    let excerpt = cleanPortalBoilerplateText(jsonLd?.description || metaDesc || '').slice(0, 280);
    if (!excerpt && content) {
      excerpt = content.split(/(?<=[.!?])\s+|\n+/)[0].slice(0, 240);
    }

    if (!title && !content) {
      return res.status(422).json({ error: 'ഈ ലിങ്കിൽ നിന്ന് വാർത്തയുടെ വിവരങ്ങൾ കണ്ടെത്താനായില്ല.' });
    }

    const combined = `${title}\n${content}`;
    const mlCount = (combined.match(/[\u0D00-\u0D7F]/g) || []).length;
    const totalLetters = (combined.match(/\p{L}/gu) || []).length;
    let translated = false;

    const urlSlugWords = parsedUrl.pathname
      .split('/')
      .pop()
      .replace(/-[a-z0-9]{6,}$/i, '')
      .replace(/[-_]+/g, ' ')
      .trim();

    if (totalLetters > 0 && (mlCount < 25 || mlCount / totalLetters < 0.45)) {
      const [trTitle, trExcerpt, trContent] = await Promise.all([
        freeGoogleTranslateText(title, 'ml'),
        excerpt ? freeGoogleTranslateText(excerpt, 'ml') : Promise.resolve(''),
        freeGoogleTranslateText(content.slice(0, 5000), 'ml')
      ]);
      title = trTitle || title;
      excerpt = trExcerpt || excerpt;
      content = trContent || content;
      translated = true;
    }

    const suggestedCategory = guessPortalCategoryFromNews(rawUrl, `${title} ${content.slice(0, 600)}`);
    const imageQuery = urlSlugWords && /[a-zA-Z]{3,}/.test(urlSlugWords)
      ? urlSlugWords.split(/\s+/).slice(0, 6).join(' ')
      : await buildEnglishImageKeywords(title);

    res.json({
      ok: true,
      title,
      excerpt: excerpt.slice(0, 300),
      content: content.slice(0, 8000),
      suggestedCategory,
      imageQuery,
      translatedToMalayalam: translated,
      sourceDomain: parsedUrl.hostname.replace(/^www\./, '')
    });
  } catch (err) {
    res.status(422).json({ error: err?.message || 'വെബ്സൈറ്റിൽ നിന്ന് വാർത്ത എടുക്കാൻ കഴിഞ്ഞില്ല.' });
  }
});

app.post('/api/cms/search-images', requireAuthApi, async (req, res) => {
  try {
    const rawQuery = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
    const contextText = typeof req.body?.contextText === 'string' ? req.body.contextText.trim() : '';
    const limit = Math.min(5, Math.max(1, Number(req.body?.limit) || 5));
    const topic = rawQuery || contextText;
    if (!topic) {
      return res.status(400).json({ error: 'ചിത്രങ്ങൾ തിരയാൻ ഒരു കീവേഡ് നൽകുക.' });
    }
    const queryUsed = await buildEnglishImageKeywords(topic);
    const images = await searchWikiAndCommonsImages(queryUsed, limit);
    res.json({ success: true, queryUsed, images });
  } catch (err) {
    res.status(500).json({ error: err?.message || 'Image search failed' });
  }
});

app.post('/api/cms/import-image', requireAuthApi, async (req, res) => {
  try {
    const rawUrl = typeof req.body?.imageUrl === 'string' ? req.body.imageUrl.trim() : '';
    const parsedUrl = await assertSafePublicHttpUrl(rawUrl);

    const imgRes = await fetch(parsedUrl.toString(), {
      signal: AbortSignal.timeout(12000),
      headers: {
        'User-Agent': 'NewsFourPortal/1.0 (https://newsfour-portal.onrender.com; draftnewsportal@gmail.com)',
        Accept: 'image/*,*/*;q=0.8'
      }
    });
    if (!imgRes.ok) {
      return res.status(422).json({ error: `Could not fetch selected image (HTTP ${imgRes.status})` });
    }
    const mime = (imgRes.headers.get('content-type') || 'image/jpeg').split(';')[0].trim().toLowerCase();
    const extByMime = {
      'image/jpeg': '.jpg',
      'image/jpg': '.jpg',
      'image/png': '.png',
      'image/webp': '.webp',
      'image/gif': '.gif'
    };
    const ext = extByMime[mime] || '.jpg';
    const buf = Buffer.from(await imgRes.arrayBuffer());
    if (buf.length === 0 || buf.length > 8 * 1024 * 1024) {
      return res.status(422).json({ error: 'Selected image size must be under 8MB.' });
    }

    const safeName = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}${ext}`;
    fs.writeFileSync(path.join(uploadsDir, safeName), buf);

    if (dbReady && dbPool) {
      await dbPool.query(
        `INSERT INTO portal_uploads (filename, mime, data)
         VALUES ($1, $2, $3)
         ON CONFLICT (filename) DO UPDATE SET mime = EXCLUDED.mime, data = EXCLUDED.data`,
        [safeName, mime, buf]
      );
    }

    res.json({ success: true, url: `/uploads/${safeName}` });
  } catch (err) {
    res.status(422).json({ error: err?.message || 'Failed to import image to portal' });
  }
});

// Fallback to front page for any non-API routes
app.use((req, res, next) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'Endpoint not found' });
  if (path.extname(req.path)) {
    return res.status(404).send('Not Found');
  }
  res.sendFile('index.html', { root: path.join(__dirname, 'public') }, (err) => {
    if (err && !res.headersSent) {
      res.status(500).send('Error loading page');
    }
  });
});

// Start Server (initialize DB store first if DATABASE_URL is configured)
(async () => {
  await initDatabase();
  if (!fs.existsSync(settingsFile) && memStore.settings === null) writeJsonLocalOnly(settingsFile, defaultSettings);
  if (!fs.existsSync(articlesFile) && memStore.articles === null) writeJsonLocalOnly(articlesFile, defaultArticles);
  initAuth();

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`====================================================`);
    console.log(`📰 NEWSFOUR (NEWSഫോർ) DIGITAL NEWS PORTAL IS LIVE!`);
    console.log(`💾 Storage Engine:  ${getStorageMode()}`);
    console.log(`💻 Local Computer:  http://localhost:${PORT}`);
    console.log(`📱 Mobile / Wi-Fi:   http://192.168.1.7:${PORT}`);
    console.log(`✍️ Journalist Desk: http://localhost:${PORT}/admin.html`);
    console.log(`====================================================`);
  });
})();
