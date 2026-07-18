const express = require('express');
const cookieParser = require('cookie-parser');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const PDFDocument = require('pdfkit');
const nodemailer = require('nodemailer');

const app = express();
const PORT = process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const JWT_SECRET = process.env.JWT_SECRET || 'CHANGE-ME-IN-RENDER';
const INITIAL_ADMIN_USER = process.env.INITIAL_ADMIN_USER || 'admin';
const INITIAL_ADMIN_PASSWORD = process.env.INITIAL_ADMIN_PASSWORD || 'cc123';

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

function readDb() {
  if (!fs.existsSync(DB_FILE)) return { users: [], cases: [], logs: [] };
  return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
}
function writeDb(db) {
  const temp = DB_FILE + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(db, null, 2));
  fs.renameSync(temp, DB_FILE);
}
function initDb() {
  const db = readDb();
  if (!db.users.some(u => u.role === 'admin')) {
    db.users.push({
      id: crypto.randomUUID(), username: INITIAL_ADMIN_USER,
      passwordHash: bcrypt.hashSync(INITIAL_ADMIN_PASSWORD, 12),
      name: 'Administrator', phone: '', role: 'admin', active: true,
      mustChangePassword: true, createdAt: new Date().toISOString()
    });
    writeDb(db);
    console.log(`Initial admin created: ${INITIAL_ADMIN_USER}`);
  }
}
initDb();

app.disable('x-powered-by');
app.use(express.json({ limit: '2mb' }));
app.use(cookieParser());
app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '1y', immutable: true }));
app.use(express.static(path.join(__dirname, 'public')));

function auth(req, res, next) {
  try {
    const token = req.cookies.rp_token;
    if (!token) return res.status(401).json({ error: 'Ikke logget ind' });
    const payload = jwt.verify(token, JWT_SECRET);
    const db = readDb();
    const user = db.users.find(u => u.id === payload.sub && u.active);
    if (!user) return res.status(401).json({ error: 'Brugeren er deaktiveret' });
    req.user = user;
    next();
  } catch {
    res.status(401).json({ error: 'Sessionen er udløbet' });
  }
}
function roles(...allowed) {
  return (req, res, next) => allowed.includes(req.user.role) ? next() : res.status(403).json({ error: 'Ingen adgang' });
}
function publicUser(u) {
  return { id: u.id, username: u.username, name: u.name, phone: u.phone, role: u.role, active: u.active, mustChangePassword: !!u.mustChangePassword };
}
function normContainer(v) {
  return String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 11);
}
function safeFileName(original) {
  const ext = path.extname(original || '').toLowerCase();
  const ok = ['.jpg', '.jpeg', '.png', '.webp', '.heic'].includes(ext) ? ext : '.jpg';
  return `${Date.now()}-${crypto.randomUUID()}${ok}`;
}
const storage = multer.diskStorage({
  destination: (_, __, cb) => cb(null, UPLOAD_DIR),
  filename: (_, file, cb) => cb(null, safeFileName(file.originalname))
});
const upload = multer({ storage, limits: { fileSize: 15 * 1024 * 1024 }, fileFilter: (_, file, cb) => cb(null, /^image\//.test(file.mimetype)) });

app.post('/api/login', (req, res) => {
  const { username, password } = req.body || {};
  const db = readDb();
  const user = db.users.find(u => u.username.toLowerCase() === String(username || '').trim().toLowerCase());
  if (!user || !user.active || !bcrypt.compareSync(String(password || ''), user.passwordHash)) {
    return res.status(401).json({ error: 'Forkert brugernavn eller adgangskode' });
  }
  const token = jwt.sign({ sub: user.id }, JWT_SECRET, { expiresIn: '12h' });
  res.cookie('rp_token', token, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', maxAge: 12 * 3600 * 1000 });
  res.json({ user: publicUser(user) });
});
app.post('/api/logout', (_, res) => { res.clearCookie('rp_token'); res.json({ ok: true }); });
app.get('/api/me', auth, (req, res) => res.json({ user: publicUser(req.user) }));
app.post('/api/change-password', auth, (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!bcrypt.compareSync(String(currentPassword || ''), req.user.passwordHash)) return res.status(400).json({ error: 'Nuværende kode er forkert' });
  if (String(newPassword || '').length < 6) return res.status(400).json({ error: 'Den nye kode skal være mindst 6 tegn' });
  const db = readDb();
  const user = db.users.find(u => u.id === req.user.id);
  user.passwordHash = bcrypt.hashSync(newPassword, 12);
  user.mustChangePassword = false;
  writeDb(db);
  res.json({ ok: true });
});

app.patch('/api/profile', auth, (req, res) => {
  const { name, phone, currentPassword, newPassword } = req.body || {};
  const cleanName = String(name || '').trim();
  const cleanPhone = String(phone || '').trim();
  if (!cleanName) return res.status(400).json({ error: 'Navn skal udfyldes' });
  const db = readDb();
  const user = db.users.find(u => u.id === req.user.id);
  if (!user) return res.status(404).json({ error: 'Brugeren findes ikke' });
  user.name = cleanName;
  user.phone = cleanPhone;
  if (newPassword) {
    if (!bcrypt.compareSync(String(currentPassword || ''), user.passwordHash)) return res.status(400).json({ error: 'Nuværende kode er forkert' });
    if (String(newPassword).length < 6) return res.status(400).json({ error: 'Den nye kode skal være mindst 6 tegn' });
    user.passwordHash = bcrypt.hashSync(String(newPassword), 12);
    user.mustChangePassword = false;
  }
  writeDb(db);
  res.json({ user: publicUser(user) });
});

app.get('/api/cases', auth, (req, res) => {
  const db = readDb();
  let cases = db.cases || [];
  const q = normContainer(req.query.q || '');
  if (q) cases = cases.filter(c => c.containerNo.includes(q));
  cases = cases.sort((a,b) => new Date(b.createdAt) - new Date(a.createdAt));
  res.json({ cases });
});

function pdfFileName(c) {
  return `ReeferKontrol-${c.containerNo}-${String(c.deliveredAt || c.createdAt || '').slice(0,10)}.pdf`;
}
function addImageToPdf(doc, filePath, title) {
  if (!filePath || !fs.existsSync(filePath)) return;
  try {
    if (doc.y > 600) doc.addPage();
    doc.font('Helvetica-Bold').fontSize(13).fillColor('#083f61').text(title);
    doc.moveDown(0.4);
    const y = doc.y;
    doc.image(filePath, 52, y, { fit: [490, 350], align: 'center', valign: 'center' });
    doc.y = y + 365;
  } catch (error) {
    doc.font('Helvetica').fontSize(9).fillColor('#b42318').text(`${title} kunne ikke indlæses i PDF-filen.`);
  }
}
function buildCasePdf(c) {
  const doc = new PDFDocument({ size: 'A4', margin: 52, info: { Title: `ReeferKontrol ${c.containerNo}`, Author: 'ReeferKontrol' } });
  const logoPath = path.join(__dirname, 'public', 'logo.jpeg');
  if (fs.existsSync(logoPath)) {
    try { doc.image(logoPath, 52, 42, { fit: [58, 58] }); } catch {}
  }
  doc.font('Helvetica-Bold').fontSize(22).fillColor('#083f61').text('ReeferKontrol', 125, 48);
  doc.font('Helvetica').fontSize(10).fillColor('#687984').text('Dokumentation for udlevering af kølecontainer', 125, 76);
  doc.moveTo(52, 112).lineTo(543, 112).strokeColor('#dbe6ec').stroke();
  doc.y = 132;
  doc.font('Helvetica-Bold').fontSize(13).fillColor('#083f61').text(`Status: ${c.status}`);
  doc.moveDown(0.8);
  const rows = [
    ['Containernummer', c.containerNo],
    ['Indstillet temperatur', `${c.temperature} °C`],
    ['Udleveret', new Date(c.deliveredAt).toLocaleString('da-DK')],
    ['GPS-position', `${Number(c.gps.latitude).toFixed(6)}, ${Number(c.gps.longitude).toFixed(6)} (ca. ${Math.round(Number(c.gps.accuracy) || 0)} m)`],
    ['Registreret af', c.employee?.name || '—'],
    ['Dokumentation opbevares til', new Date(c.keepUntil).toLocaleString('da-DK')]
  ];
  for (const [label, value] of rows) {
    doc.font('Helvetica-Bold').fontSize(10).fillColor('#18242c').text(`${label}:`, { continued: true, width: 155 });
    doc.font('Helvetica').text(` ${value}`);
    doc.moveDown(0.25);
  }
  doc.moveDown(1);
  const tempPath = c.temperaturePhotoUrl?.startsWith('/uploads/') ? path.join(UPLOAD_DIR, path.basename(c.temperaturePhotoUrl)) : null;
  const containerPath = c.containerPhotoUrl?.startsWith('/uploads/') ? path.join(UPLOAD_DIR, path.basename(c.containerPhotoUrl)) : null;
  addImageToPdf(doc, tempPath, 'Foto af temperaturdisplay');
  addImageToPdf(doc, containerPath, 'Foto af containernummer');
  if (doc.y > 650) doc.addPage();
  doc.font('Helvetica-Bold').fontSize(13).fillColor('#083f61').text('Aktivitetslog');
  doc.moveDown(0.5);
  for (const log of c.logs || []) {
    doc.font('Helvetica-Bold').fontSize(9).fillColor('#18242c').text(log.action);
    doc.font('Helvetica').fontSize(8).fillColor('#687984').text(`${new Date(log.at).toLocaleString('da-DK')} · ${log.by}`);
    doc.moveDown(0.45);
  }
  doc.font('Helvetica').fontSize(8).fillColor('#687984').text('Dokumentet er automatisk genereret af ReeferKontrol.', 52, 790, { align: 'center', width: 491 });
  return doc;
}

app.get('/api/cases/:id', auth, (req, res) => {
  const c = (readDb().cases || []).find(x => x.id === req.params.id);
  if (!c) return res.status(404).json({ error: 'Sagen findes ikke' });
  res.json({ case: c });
});


app.get('/api/cases/:id/pdf', auth, (req, res) => {
  const c = (readDb().cases || []).find(x => x.id === req.params.id);
  if (!c) return res.status(404).json({ error: 'Sagen findes ikke' });
  const filename = pdfFileName(c);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  const pdf = buildCasePdf(c);
  pdf.pipe(res);
  pdf.end();
});

app.post('/api/cases/:id/email', auth, roles('office','admin'), async (req, res) => {
  const c = (readDb().cases || []).find(x => x.id === req.params.id);
  if (!c) return res.status(404).json({ error: 'Sagen findes ikke' });
  const to = String(req.body?.to || '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return res.status(400).json({ error: 'Indtast en gyldig e-mailadresse' });
  const host = process.env.SMTP_HOST, user = process.env.SMTP_USER, pass = process.env.SMTP_PASS;
  if (!host || !user || !pass) return res.status(503).json({ error: 'E-mail er ikke konfigureret på Render endnu. Tilføj SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS og MAIL_FROM.' });
  const transporter = nodemailer.createTransport({
    host,
    port: Number(process.env.SMTP_PORT || 587),
    secure: String(process.env.SMTP_SECURE || 'false') === 'true',
    auth: { user, pass }
  });
  const chunks = [];
  const pdf = buildCasePdf(c);
  pdf.on('data', chunk => chunks.push(chunk));
  const pdfBuffer = await new Promise((resolve, reject) => { pdf.on('end', () => resolve(Buffer.concat(chunks))); pdf.on('error', reject); pdf.end(); });
  await transporter.sendMail({
    from: process.env.MAIL_FROM || user,
    to,
    subject: `Dokumentation for container ${c.containerNo}`,
    text: String(req.body?.message || '').trim() || `Vedhæftet er dokumentation for udlevering af container ${c.containerNo}.`,
    attachments: [{ filename: pdfFileName(c), content: pdfBuffer, contentType: 'application/pdf' }]
  });
  res.json({ ok: true });
});

app.delete('/api/cases/:id', auth, roles('office'), (req, res) => {
  const db = readDb();
  const index = (db.cases || []).findIndex(x => x.id === req.params.id);
  if (index < 0) return res.status(404).json({ error: 'Sagen findes ikke' });
  const removed = db.cases[index];
  db.cases.splice(index, 1);
  db.logs = db.logs || [];
  db.logs.push({ action: 'Sag slettet', caseId: removed.id, containerNo: removed.containerNo, at: new Date().toISOString(), by: req.user.name, userId: req.user.id });
  for (const url of [removed.containerPhotoUrl, removed.temperaturePhotoUrl]) {
    if (!url || !url.startsWith('/uploads/')) continue;
    const file = path.join(UPLOAD_DIR, path.basename(url));
    try { if (fs.existsSync(file)) fs.unlinkSync(file); } catch (error) { console.error('Kunne ikke slette billedfil', file, error); }
  }
  writeDb(db);
  res.json({ ok: true });
});
app.post('/api/cases', auth, roles('employee','admin'), upload.fields([{ name: 'containerPhoto', maxCount: 1 }, { name: 'temperaturePhoto', maxCount: 1 }]), (req, res) => {
  const containerNo = normContainer(req.body.containerNo);
  const temp = String(req.body.temperature || '').trim();
  const lat = Number(req.body.latitude), lng = Number(req.body.longitude), accuracy = Number(req.body.accuracy);
  if (!/^[A-Z]{4}\d{7}$/.test(containerNo)) return res.status(400).json({ error: 'Containernummer skal være 4 bogstaver og 7 tal' });
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return res.status(400).json({ error: 'GPS-position mangler' });
  if (!req.files?.temperaturePhoto?.[0]) return res.status(400).json({ error: 'Foto af temperaturdisplay mangler' });
  const db = readDb();
  const existing = (db.cases || []).find(c => c.containerNo === containerNo);
  if (existing) return res.status(409).json({ error: 'Der findes allerede én sag for dette containernummer', caseId: existing.id });
  const now = new Date();
  const keepUntil = new Date(now); keepUntil.setFullYear(keepUntil.getFullYear() + 5);
  const c = {
    id: crypto.randomUUID(), containerNo, temperature: temp,
    status: 'Udleveret', createdAt: now.toISOString(), deliveredAt: now.toISOString(), keepUntil: keepUntil.toISOString(),
    employee: { id: req.user.id, name: req.user.name, username: req.user.username, phone: req.user.phone },
    gps: { latitude: lat, longitude: lng, accuracy, capturedAt: req.body.gpsCapturedAt || now.toISOString() },
    containerPhotoUrl: req.files?.containerPhoto?.[0] ? `/uploads/${req.files.containerPhoto[0].filename}` : null,
    temperaturePhotoUrl: `/uploads/${req.files.temperaturePhoto[0].filename}`,
    logs: [
      { action: 'Sag oprettet', at: now.toISOString(), by: req.user.name },
      { action: `Temperatur sat til ${temp} °C`, at: now.toISOString(), by: req.user.name },
      { action: 'GPS-position registreret automatisk', at: req.body.gpsCapturedAt || now.toISOString(), by: req.user.name },
      { action: 'Status sat til Udleveret', at: now.toISOString(), by: req.user.name }
    ]
  };
  db.cases = db.cases || []; db.cases.push(c); writeDb(db);
  res.status(201).json({ case: c });
});

app.get('/api/users', auth, roles('admin'), (req, res) => res.json({ users: readDb().users.map(publicUser) }));
app.post('/api/users', auth, roles('admin'), (req, res) => {
  const { username, password, name, phone, role } = req.body || {};
  if (!username || !password || !name || !['employee','office','admin'].includes(role)) return res.status(400).json({ error: 'Udfyld alle obligatoriske felter' });
  if (String(password).length < 6) return res.status(400).json({ error: 'Midlertidig kode skal være mindst 6 tegn' });
  const db = readDb();
  if (db.users.some(u => u.username.toLowerCase() === String(username).toLowerCase())) return res.status(409).json({ error: 'Brugernavnet findes allerede' });
  const u = { id: crypto.randomUUID(), username: String(username).trim(), passwordHash: bcrypt.hashSync(password, 12), name: String(name).trim(), phone: String(phone || '').trim(), role, active: true, mustChangePassword: true, createdAt: new Date().toISOString() };
  db.users.push(u); writeDb(db); res.status(201).json({ user: publicUser(u) });
});
app.patch('/api/users/:id', auth, roles('admin'), (req, res) => {
  const db = readDb(); const u = db.users.find(x => x.id === req.params.id);
  if (!u) return res.status(404).json({ error: 'Brugeren findes ikke' });
  if (u.id === req.user.id && req.body.active === false) return res.status(400).json({ error: 'Du kan ikke deaktivere dit eget login' });
  if (typeof req.body.active === 'boolean') u.active = req.body.active;
  if (req.body.password) { if (String(req.body.password).length < 6) return res.status(400).json({ error: 'Koden skal være mindst 6 tegn' }); u.passwordHash = bcrypt.hashSync(req.body.password, 12); u.mustChangePassword = true; }
  writeDb(db); res.json({ user: publicUser(u) });
});

app.use((req, res, next) => { if (req.method === 'GET') return res.sendFile(path.join(__dirname, 'public', 'index.html')); next(); });
app.use((err, req, res, next) => {
  console.error(err);
  if (err instanceof multer.MulterError) return res.status(400).json({ error: 'Billedfilen er for stor eller ugyldig' });
  res.status(500).json({ error: 'Der opstod en serverfejl' });
});
app.listen(PORT, '0.0.0.0', () => console.log(`ReeferKontrol kører på port ${PORT}`));
