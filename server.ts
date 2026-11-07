import http from 'http';
import express from 'express';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import { 
  upsertSqlUser, 
  getSqlUserByUid, 
  getSqlUserByEmail, 
  saveSqlStudySession, 
  getSqlStudySessions, 
  saveSqlRevisionCard, 
  getSqlRevisionCards 
} from './src/db/queries.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: '10mb' }));

// Anti-caching headers for HTML and client assets to ensure instant code delivery
app.use((req, res, next) => {
  if (req.path === '/' || req.path.endsWith('.html') || req.path.endsWith('.js') || req.path.endsWith('.tsx') || req.path.endsWith('.ts')) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.setHeader('Surrogate-Control', 'no-store');
  }
  next();
});

// ============================================================================
// SERVER-SIDE PRIVATE USER & FOCUS SCORE TRACKING ENGINE (OWNER ONLY)
// ============================================================================
const DATA_DIR = path.resolve(__dirname, 'server_data');
const TRACKING_FILE = path.resolve(DATA_DIR, 'tracked_users.json');
const OWNER_EMAIL = 'tejaskapoor2010@gmail.com';
const ADMIN_SECRET_KEY = process.env.ADMIN_SECRET_KEY || 'focura-owner-2026';

interface TrackedSessionSummary {
  id: string;
  startTime: number;
  durationSeconds: number;
  focusedSeconds: number;
  focusScore: number;
  stream: string;
  subject: string;
  subTopic?: string;
  distractionCount: number;
  completedAt: string;
}

interface ServerTrackedUser {
  id: string;
  name: string;
  email: string;
  stream: string;
  targetExam?: string;
  provider?: string;
  avatar?: string;
  firstLoginAt: string;
  lastLoginAt: string;
  totalLogins: number;
  lastIp: string;
  lastUserAgent: string;
  totalFocusMinutes: number;
  totalSessions: number;
  averageFocusScore: number;
  latestFocusScore: number;
  highestFocusScore: number;
  sessions: TrackedSessionSummary[];
}

interface TrackingDatabase {
  users: Record<string, ServerTrackedUser>;
  lastUpdated: string;
}

// ============================================================================
// RAZORPAY PAYMENT & REVENUE PERSISTENCE ENGINE
// ============================================================================
const PAYMENTS_FILE = path.resolve(DATA_DIR, 'payments.json');

export interface PaymentRecord {
  id: string; // razorpay_payment_id
  orderId: string; // razorpay_order_id
  paymentId: string;
  signature?: string;
  userId: string;
  userName: string;
  userEmail: string;
  plan: string;
  amount: number; // in INR
  currency: string;
  status: 'captured' | 'failed' | 'pending';
  method: string;
  createdAt: string;
  verified: boolean;
  isSandbox: boolean;
}

export interface PaymentsDatabase {
  payments: PaymentRecord[];
  totalRevenueInr: number;
  lastUpdated: string;
}

function loadPaymentsDb(): PaymentsDatabase {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (!fs.existsSync(PAYMENTS_FILE)) {
      const initial: PaymentsDatabase = { payments: [], totalRevenueInr: 0, lastUpdated: new Date().toISOString() };
      fs.writeFileSync(PAYMENTS_FILE, JSON.stringify(initial, null, 2));
      return initial;
    }
    const raw = fs.readFileSync(PAYMENTS_FILE, 'utf-8');
    return JSON.parse(raw);
  } catch (err) {
    console.error('Failed to load payments db:', err);
    return { payments: [], totalRevenueInr: 0, lastUpdated: new Date().toISOString() };
  }
}

function savePaymentsDb(db: PaymentsDatabase) {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    db.lastUpdated = new Date().toISOString();
    db.totalRevenueInr = db.payments
      .filter((p) => p.status === 'captured')
      .reduce((sum, p) => sum + (p.amount || 0), 0);
    fs.writeFileSync(PAYMENTS_FILE, JSON.stringify(db, null, 2));
  } catch (err) {
    console.error('Failed to save payments db:', err);
  }
}

// Ensure server data directory and file exist
function loadTrackingDb(): TrackingDatabase {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (!fs.existsSync(TRACKING_FILE)) {
      const initial: TrackingDatabase = { users: {}, lastUpdated: new Date().toISOString() };
      fs.writeFileSync(TRACKING_FILE, JSON.stringify(initial, null, 2));
      return initial;
    }
    const raw = fs.readFileSync(TRACKING_FILE, 'utf-8');
    return JSON.parse(raw);
  } catch (err) {
    console.error('Failed to load tracking db:', err);
    return { users: {}, lastUpdated: new Date().toISOString() };
  }
}

function saveTrackingDb(db: TrackingDatabase) {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    db.lastUpdated = new Date().toISOString();
    fs.writeFileSync(TRACKING_FILE, JSON.stringify(db, null, 2));
  } catch (err) {
    console.error('Failed to save tracking db:', err);
  }
}

// Validate admin access (strictly private to the owner)
function isAuthorizedAdmin(req: express.Request): boolean {
  const adminKey = req.headers['x-admin-key'] || req.query.adminKey;
  const userEmail = (req.headers['x-user-email'] as string || req.query.userEmail as string || '').toLowerCase().trim();

  if (adminKey === ADMIN_SECRET_KEY) return true;
  if (userEmail === OWNER_EMAIL.toLowerCase()) return true;
  return false;
}

/**
 * 1. Track User Login (Server-Side)
 * Called every time a user logs in or initializes a session
 */
app.post('/api/track/login', (req, res) => {
  try {
    const { id, name, email, stream, targetExam, provider, avatar } = req.body;
    if (!id || !email) {
      return res.status(400).json({ error: 'id and email are required' });
    }

    const db = loadTrackingDb();
    const cleanId = String(id).trim();
    const cleanEmail = String(email).trim().toLowerCase();
    const ip = (req.headers['x-forwarded-for'] as string || req.socket.remoteAddress || '127.0.0.1').split(',')[0].trim();
    const userAgent = req.headers['user-agent'] || 'Unknown';
    const now = new Date().toISOString();

    if (!db.users[cleanId]) {
      // First-time login registration
      db.users[cleanId] = {
        id: cleanId,
        name: name || 'Student',
        email: cleanEmail,
        stream: stream || 'science',
        targetExam: targetExam || '',
        provider: provider || 'email',
        avatar: avatar || '',
        firstLoginAt: now,
        lastLoginAt: now,
        totalLogins: 1,
        lastIp: ip,
        lastUserAgent: userAgent,
        totalFocusMinutes: 0,
        totalSessions: 0,
        averageFocusScore: 0,
        latestFocusScore: 0,
        highestFocusScore: 0,
        sessions: [],
      };
    } else {
      // Returning user login
      const existing = db.users[cleanId];
      existing.name = name || existing.name;
      existing.email = cleanEmail;
      existing.stream = stream || existing.stream;
      existing.targetExam = targetExam || existing.targetExam;
      existing.avatar = avatar || existing.avatar;
      existing.lastLoginAt = now;
      existing.totalLogins = (existing.totalLogins || 0) + 1;
      existing.lastIp = ip;
      existing.lastUserAgent = userAgent;
    }

    saveTrackingDb(db);

    // Synchronize to PostgreSQL Cloud SQL
    upsertSqlUser({
      id: cleanId,
      name: name || 'Student',
      email: cleanEmail,
      stream: stream || 'science',
      targetExam: targetExam || '',
      provider: provider || 'email',
      avatar: avatar || '',
    }).catch((err) => console.warn('SQL user sync notice:', err?.message));

    res.json({
      success: true,
      message: 'Login tracked on server',
      userId: cleanId,
      subscription: (db.users[cleanId] as any)?.subscription || null,
    });
  } catch (err: any) {
    console.error('Error tracking login:', err);
    res.status(500).json({ error: 'Internal server error tracking login' });
  }
});

// ============================================================================
// CLOUD SQL (POSTGRESQL RELATIONAL DATABASE) API ENDPOINTS
// ============================================================================

app.post('/api/db/user', async (req, res) => {
  try {
    const user = await upsertSqlUser(req.body);
    res.json({ success: true, user });
  } catch (error: any) {
    console.error('API /api/db/user error:', error);
    res.status(500).json({ error: error.message || 'Failed to save user in SQL database' });
  }
});

app.get('/api/db/user/:uid', async (req, res) => {
  try {
    const user = await getSqlUserByUid(req.params.uid);
    res.json({ success: true, user });
  } catch (error: any) {
    console.error('API /api/db/user/:uid error:', error);
    res.status(500).json({ error: error.message || 'Failed to get user from SQL database' });
  }
});

app.get('/api/db/user-by-email/:email', async (req, res) => {
  try {
    const user = await getSqlUserByEmail(req.params.email);
    res.json({ success: true, user });
  } catch (error: any) {
    console.error('API /api/db/user-by-email error:', error);
    res.status(500).json({ error: error.message || 'Failed to get user by email from SQL database' });
  }
});

app.post('/api/db/session', async (req, res) => {
  try {
    const session = await saveSqlStudySession(req.body);
    res.json({ success: true, session });
  } catch (error: any) {
    console.error('API /api/db/session error:', error);
    res.status(500).json({ error: error.message || 'Failed to save session in SQL database' });
  }
});

app.get('/api/db/sessions/:userId', async (req, res) => {
  try {
    const sessions = await getSqlStudySessions(req.params.userId);
    res.json({ success: true, sessions });
  } catch (error: any) {
    console.error('API /api/db/sessions error:', error);
    res.status(500).json({ error: error.message || 'Failed to get sessions from SQL database' });
  }
});

app.post('/api/db/revision', async (req, res) => {
  try {
    const card = await saveSqlRevisionCard(req.body);
    res.json({ success: true, card });
  } catch (error: any) {
    console.error('API /api/db/revision error:', error);
    res.status(500).json({ error: error.message || 'Failed to save revision card in SQL database' });
  }
});

app.get('/api/db/revisions/:userId', async (req, res) => {
  try {
    const cards = await getSqlRevisionCards(req.params.userId);
    res.json({ success: true, cards });
  } catch (error: any) {
    console.error('API /api/db/revisions error:', error);
    res.status(500).json({ error: error.message || 'Failed to get revision cards from SQL database' });
  }
});

/**
 * 1.1 Check User Subscription Status from Server
 */
app.get('/api/user/subscription/:userId', (req, res) => {
  try {
    const cleanId = String(req.params.userId || '').trim();
    if (!cleanId) {
      return res.status(400).json({ error: 'userId is required' });
    }

    const trackingDb = loadTrackingDb();
    const user = trackingDb.users[cleanId];
    if (user && (user as any).subscription) {
      return res.json({
        success: true,
        subscription: (user as any).subscription,
      });
    }

    // Check payments DB for this user if subscription field not populated yet
    const paymentsDb = loadPaymentsDb();
    const userPayment = paymentsDb.payments.find(
      (p) => p.userId === cleanId && (p.status === 'captured' || p.verified)
    );

    if (userPayment) {
      const activeSub = {
        plan: userPayment.plan,
        status: 'active',
        isDemo: false,
        activatedAt: userPayment.createdAt,
        amountPaid: userPayment.amount,
        paymentMethod: userPayment.method,
      };
      return res.json({
        success: true,
        subscription: activeSub,
      });
    }

    res.json({
      success: true,
      subscription: null,
    });
  } catch (err: any) {
    console.error('Error fetching subscription:', err);
    res.status(500).json({ error: 'Internal server error fetching subscription' });
  }
});

/**
 * 2. Track Study Session & Focus Score (Server-Side)
 * Called every time a user completes a focus session
 */
app.post('/api/track/session', (req, res) => {
  try {
    const { userId, session } = req.body;
    if (!userId || !session || typeof session.focusScore !== 'number') {
      return res.status(400).json({ error: 'userId and valid session object with focusScore are required' });
    }

    const db = loadTrackingDb();
    const cleanId = String(userId).trim();
    const user = db.users[cleanId];

    if (!user) {
      return res.status(404).json({ error: 'User not found in server tracking database' });
    }

    const durationSec = Number(session.durationSeconds) || 0;
    const focusedSec = Number(session.focusedSeconds) || durationSec;
    const focusScore = Math.min(100, Math.max(0, Math.round(session.focusScore)));
    const distractionEvents = Array.isArray(session.distractionEvents) ? session.distractionEvents.length : 0;

    const summary: TrackedSessionSummary = {
      id: session.id || `ses_${Date.now()}`,
      startTime: session.startTime || Date.now(),
      durationSeconds: durationSec,
      focusedSeconds: focusedSec,
      focusScore,
      stream: session.stream || user.stream || 'science',
      subject: session.subject || 'General Study',
      subTopic: session.subTopic || '',
      distractionCount: distractionEvents,
      completedAt: new Date().toISOString(),
    };

    user.sessions = user.sessions || [];
    user.sessions.unshift(summary);

    // Limit kept session summaries per user to prevent unbounded storage
    if (user.sessions.length > 50) {
      user.sessions = user.sessions.slice(0, 50);
    }

    // Recalculate metrics
    user.totalSessions = user.sessions.length;
    user.totalFocusMinutes = Math.round(
      user.sessions.reduce((acc, s) => acc + (s.focusedSeconds || s.durationSeconds || 0), 0) / 60
    );

    const totalScores = user.sessions.reduce((acc, s) => acc + s.focusScore, 0);
    user.averageFocusScore = Math.round(totalScores / user.sessions.length);
    user.latestFocusScore = focusScore;
    user.highestFocusScore = Math.max(user.highestFocusScore || 0, focusScore);

    saveTrackingDb(db);
    res.json({
      success: true,
      message: 'Focus session recorded on server',
      averageFocusScore: user.averageFocusScore,
      totalSessions: user.totalSessions,
    });
  } catch (err: any) {
    console.error('Error tracking session:', err);
    res.status(500).json({ error: 'Internal server error tracking session' });
  }
});

/**
 * 3. Private Owner Admin Dashboard Data (STRICTLY FOR OWNER / NOT PUBLIC)
 * Returns all tracked students, their logins, and their exact focus scores
 */
app.get('/api/admin/tracked-users', (req, res) => {
  if (!isAuthorizedAdmin(req)) {
    return res.status(403).json({
      error: 'Access Denied: This server oversight portal is private and restricted to the site owner.',
    });
  }

  try {
    const db = loadTrackingDb();
    const usersList = Object.values(db.users);

    // Sort by last login (most recent first)
    usersList.sort((a, b) => new Date(b.lastLoginAt).getTime() - new Date(a.lastLoginAt).getTime());

    // Aggregate overview stats
    const totalUsers = usersList.length;
    const totalSessions = usersList.reduce((acc, u) => acc + (u.totalSessions || 0), 0);
    const totalFocusMinutes = usersList.reduce((acc, u) => acc + (u.totalFocusMinutes || 0), 0);
    
    // Calculate global average focus score across all users with at least 1 session
    const usersWithSessions = usersList.filter(u => (u.totalSessions || 0) > 0);
    const platformAvgFocusScore = usersWithSessions.length > 0
      ? Math.round(usersWithSessions.reduce((acc, u) => acc + (u.averageFocusScore || 0), 0) / usersWithSessions.length)
      : 0;

    // Count active in last 24h
    const oneDayAgo = Date.now() - 24 * 60 * 60 * 1000;
    const activeToday = usersList.filter(u => new Date(u.lastLoginAt).getTime() > oneDayAgo).length;

    res.json({
      success: true,
      ownerEmail: OWNER_EMAIL,
      summary: {
        totalUsers,
        totalSessions,
        totalFocusMinutes,
        totalFocusHours: Math.round(totalFocusMinutes / 60),
        platformAvgFocusScore,
        activeToday,
        lastUpdated: db.lastUpdated,
      },
      users: usersList,
    });
  } catch (err: any) {
    console.error('Error in /api/admin/tracked-users:', err);
    res.status(500).json({ error: 'Internal server error fetching tracked users' });
  }
});

/**
 * 4. Private User Session Deep Dive
 */
app.get('/api/admin/user/:userId/sessions', (req, res) => {
  if (!isAuthorizedAdmin(req)) {
    return res.status(403).json({ error: 'Access Denied: Private owner endpoint.' });
  }

  try {
    const db = loadTrackingDb();
    const user = db.users[req.params.userId];
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }
    res.json({
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        stream: user.stream,
        averageFocusScore: user.averageFocusScore,
        totalFocusMinutes: user.totalFocusMinutes,
      },
      sessions: user.sessions || [],
    });
  } catch (err: any) {
    res.status(500).json({ error: 'Internal error' });
  }
});

/**
 * 5. Export Tracking Data as JSON / CSV
 */
app.get('/api/admin/export', (req, res) => {
  if (!isAuthorizedAdmin(req)) {
    return res.status(403).json({ error: 'Access Denied' });
  }

  const format = req.query.format === 'csv' ? 'csv' : 'json';
  const db = loadTrackingDb();
  const users = Object.values(db.users);

  if (format === 'csv') {
    const headers = ['ID', 'Name', 'Email', 'Stream', 'TargetExam', 'FirstLogin', 'LastLogin', 'TotalLogins', 'AvgFocusScore', 'LatestFocusScore', 'TotalSessions', 'TotalFocusMins'];
    const rows = users.map(u => [
      `"${u.id}"`,
      `"${u.name.replace(/"/g, '""')}"`,
      `"${u.email}"`,
      `"${u.stream}"`,
      `"${(u.targetExam || '').replace(/"/g, '""')}"`,
      `"${u.firstLoginAt}"`,
      `"${u.lastLoginAt}"`,
      u.totalLogins,
      u.averageFocusScore,
      u.latestFocusScore,
      u.totalSessions,
      u.totalFocusMinutes,
    ]);
    const csvContent = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="focura_user_tracking.csv"');
    return res.send(csvContent);
  }

  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', 'attachment; filename="focura_user_tracking.json"');
  res.json(db);
});

// ============================================================================
// RAZORPAY INTEGRATION & AUTO-ACTIVATION ENDPOINTS
// ============================================================================

function getRazorpayCredentials() {
  const rawId = process.env.RAZORPAY_KEY_ID || '';
  const rawSecret = process.env.RAZORPAY_KEY_SECRET || '';
  const keyId = rawId.replace(/['"\r\n]/g, '').trim();
  const keySecret = rawSecret.replace(/['"\r\n]/g, '').trim();

  // If placeholder or empty, consider not configured
  const isPlaceholder = 
    !keyId || 
    !keySecret || 
    keyId.includes('yourKeyId') || 
    keyId.includes('placeholder') || 
    keySecret.includes('yourRazorpayKeySecret');

  return {
    keyId,
    keySecret,
    isConfigured: !isPlaceholder,
    isLive: keyId.startsWith('rzp_live_'),
  };
}

/**
 * 6. Get Razorpay Public Config
 * Used by frontend to determine whether live Razorpay checkout is configured
 */
app.get('/api/razorpay/config', (req, res) => {
  const creds = getRazorpayCredentials();

  res.json({
    isConfigured: creds.isConfigured,
    isLive: creds.isLive,
    keyId: creds.isConfigured ? creds.keyId : null,
    businessName: 'Focura Smart Study',
    description: 'AI Focus Platform & Study Mastery',
    themeColor: '#f59e0b',
    settlementOwner: OWNER_EMAIL,
    currency: 'INR',
  });
});

/**
 * 7. Create Razorpay Order
 * Calls official Razorpay Orders API if keys are provided,
 * or generates simulated test order so user can test immediate plan activation!
 */
app.post('/api/razorpay/create-order', async (req, res) => {
  try {
    const { plan, amount, currency = 'INR', userId, userEmail, userName } = req.body;
    if (!plan) {
      return res.status(400).json({ error: 'Plan is required' });
    }

    const cleanAmount = Math.max(1, Math.round(Number(amount) || (plan === 'ultra_premium' ? 599 : 299)));
    const targetCurrency = String(currency || 'INR').toUpperCase();
    const amountInSmallestUnit = cleanAmount * 100;

    const creds = getRazorpayCredentials();

    // If live/test Razorpay API credentials exist in environment
    if (creds.isConfigured) {
      const basicAuth = Buffer.from(`${creds.keyId}:${creds.keySecret}`).toString('base64');
      const receipt = `rcpt_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 6)}`;
      const safeNotes = {
        userId: String(userId || 'student').substring(0, 40),
        userEmail: String(userEmail || '').substring(0, 40),
        userName: String(userName || 'Student').substring(0, 40),
        plan: String(plan).substring(0, 30),
        platform: 'Focura',
      };

      try {
        const response = await fetch('https://api.razorpay.com/v1/orders', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Basic ${basicAuth}`,
          },
          body: JSON.stringify({
            amount: amountInSmallestUnit,
            currency: targetCurrency,
            receipt,
            notes: safeNotes,
          }),
        });

        if (!response.ok) {
          const errorText = await response.text();
          console.error(`[Razorpay Order API error ${response.status}]:`, errorText);

          let parsedDescription = '';
          try {
            const parsed = JSON.parse(errorText);
            parsedDescription = parsed.error?.description || parsed.message || '';
          } catch {}

          let friendlyError = 'Razorpay failed to create order';
          if (response.status === 401) {
            friendlyError = 'Razorpay Authentication Failed: Please check your API Key ID and Key Secret.';
          } else if (parsedDescription) {
            friendlyError = `Razorpay: ${parsedDescription}`;
          }

          return res.status(response.status).json({
            error: friendlyError,
            details: errorText,
            isSandboxAvailable: true,
          });
        }

        const orderData = await response.json();
        return res.json({
          success: true,
          orderId: orderData.id,
          amount: orderData.amount,
          currency: orderData.currency,
          keyId: creds.keyId,
          isLive: creds.isLive,
          isSandbox: false,
        });
      } catch (fetchErr: any) {
        console.error('Network error connecting to Razorpay API:', fetchErr);
        return res.status(502).json({
          error: 'Network issue contacting Razorpay payment gateway. Please retry in a moment.',
          details: fetchErr?.message || String(fetchErr),
          isSandboxAvailable: true,
        });
      }
    }

    // Interactive Demo / Sandbox Mode (Key Pending or Placeholder)
    const mockOrderId = `order_test_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 6)}`;
    return res.json({
      success: true,
      orderId: mockOrderId,
      amount: amountInSmallestUnit,
      currency: targetCurrency,
      keyId: 'rzp_test_placeholder',
      isSandbox: true,
      message: 'Running in simulated Razorpay test mode. Provide RAZORPAY_KEY_ID & RAZORPAY_KEY_SECRET in .env to receive real payments in your bank account.',
    });
  } catch (err: any) {
    console.error('Error creating Razorpay order:', err);
    res.status(500).json({ error: 'Internal server error creating Razorpay order', details: err?.message });
  }
});

/**
 * 8. Verify Payment & Automatically Activate Plan
 * Validates HMAC SHA-256 signature and activates the student's subscription
 */
app.post('/api/razorpay/verify-payment', (req, res) => {
  try {
    const {
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
      plan,
      amount,
      userId,
      userEmail,
      userName,
    } = req.body;

    const creds = getRazorpayCredentials();
    let isSignatureValid = false;

    if (creds.isConfigured && razorpay_signature && razorpay_order_id && razorpay_payment_id) {
      const expectedSignature = crypto
        .createHmac('sha256', creds.keySecret)
        .update(`${razorpay_order_id}|${razorpay_payment_id}`)
        .digest('hex');

      isSignatureValid = expectedSignature === razorpay_signature;

      if (!isSignatureValid) {
        return res.status(400).json({
          error: 'Invalid payment signature. Verification failed.',
        });
      }
    } else {
      // In sandbox/test mode
      isSignatureValid = true;
    }

    const cleanAmount = Number(amount) || (plan === 'ultra_premium' ? 599 : 299);
    const paymentId = razorpay_payment_id || `pay_test_${Date.now().toString(36)}`;
    const orderId = razorpay_order_id || `order_test_${Date.now().toString(36)}`;
    const now = new Date().toISOString();
    const isSandbox = !Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);

    // 1. Record payment in server payments database
    const paymentsDb = loadPaymentsDb();
    const paymentRecord: PaymentRecord = {
      id: paymentId,
      orderId,
      paymentId,
      signature: razorpay_signature || 'test_signature',
      userId: userId || 'student',
      userName: userName || 'Student',
      userEmail: (userEmail || '').toLowerCase(),
      plan: plan || 'premium',
      amount: cleanAmount,
      currency: 'INR',
      status: 'captured',
      method: 'Razorpay UPI / Cards / NetBanking',
      createdAt: now,
      verified: isSignatureValid,
      isSandbox,
    };
    paymentsDb.payments.unshift(paymentRecord);
    savePaymentsDb(paymentsDb);

    // 2. Automatically update user subscription on backend server tracking
    const trackingDb = loadTrackingDb();
    if (userId && trackingDb.users[userId]) {
      const user = trackingDb.users[userId];
      (user as any).subscription = {
        plan,
        status: 'active',
        isDemo: isSandbox,
        activatedAt: now,
        demoOrderId: orderId,
        paymentMethod: `Razorpay (${paymentId})`,
        amountPaid: cleanAmount,
        razorpayPaymentId: paymentId,
        razorpayOrderId: orderId,
      };
      saveTrackingDb(trackingDb);
    }

    res.json({
      success: true,
      verified: true,
      message: `Payment successful! ${plan === 'ultra_premium' ? 'Ultra Master' : 'Focus Pro'} plan is now active.`,
      plan,
      paymentId,
      orderId,
      amount: cleanAmount,
      activatedAt: now,
      isSandbox,
    });
  } catch (err: any) {
    console.error('Error verifying Razorpay payment:', err);
    res.status(500).json({ error: 'Internal server error verifying payment' });
  }
});

/**
 * 8.1 Check Order Payment Status Directly from Razorpay
 * Useful when modal closes or callback fails, but payment succeeded on user's phone!
 */
app.get('/api/razorpay/check-order/:orderId', async (req, res) => {
  try {
    const { orderId } = req.params;
    const { userId, userEmail, userName, plan } = req.query as Record<string, string>;
    const creds = getRazorpayCredentials();

    if (!creds.isConfigured) {
      return res.json({ success: false, message: 'Razorpay not configured' });
    }

    const basicAuth = Buffer.from(`${creds.keyId}:${creds.keySecret}`).toString('base64');
    const response = await fetch(`https://api.razorpay.com/v1/orders/${encodeURIComponent(orderId)}/payments`, {
      headers: { Authorization: `Basic ${basicAuth}` },
    });

    if (!response.ok) {
      return res.status(response.status).json({ success: false, error: 'Could not fetch payments for order' });
    }

    const data = await response.json();
    const payments = Array.isArray(data.items) ? data.items : [];
    const successfulPayment = payments.find(
      (p: any) => p.status === 'captured' || p.status === 'authorized'
    );

    if (successfulPayment) {
      const now = new Date().toISOString();
      const amount = Math.round(Number(successfulPayment.amount || 0) / 100);
      const cleanPlan = plan || successfulPayment.notes?.plan || 'ultra_premium';

      // Record in payments DB
      const paymentsDb = loadPaymentsDb();
      if (!paymentsDb.payments.some((p) => p.paymentId === successfulPayment.id)) {
        paymentsDb.payments.unshift({
          id: successfulPayment.id,
          orderId,
          paymentId: successfulPayment.id,
          userId: userId || successfulPayment.notes?.userId || 'student',
          userName: userName || successfulPayment.notes?.userName || 'Student',
          userEmail: (userEmail || successfulPayment.notes?.userEmail || successfulPayment.email || '').toLowerCase(),
          plan: cleanPlan,
          amount,
          currency: successfulPayment.currency || 'INR',
          status: 'captured',
          method: `Razorpay (${successfulPayment.method || 'UPI'})`,
          createdAt: now,
          verified: true,
          isSandbox: false,
        });
        savePaymentsDb(paymentsDb);
      }

      // Update user in tracking DB
      const trackingDb = loadTrackingDb();
      const targetUserId = userId || successfulPayment.notes?.userId;
      if (targetUserId && trackingDb.users[targetUserId]) {
        const u = trackingDb.users[targetUserId];
        (u as any).subscription = {
          plan: cleanPlan,
          status: 'active',
          isDemo: false,
          activatedAt: now,
          amountPaid: amount,
          razorpayPaymentId: successfulPayment.id,
          razorpayOrderId: orderId,
        };
        saveTrackingDb(trackingDb);
      }

      return res.json({
        success: true,
        verified: true,
        paymentId: successfulPayment.id,
        orderId,
        amount,
        plan: cleanPlan,
        method: successfulPayment.method,
      });
    }

    return res.json({
      success: false,
      message: 'No captured payment found yet for this order.',
    });
  } catch (err: any) {
    console.error('Error checking order payments:', err);
    res.status(500).json({ error: 'Failed to check order payments' });
  }
});

/**
 * 8.2 Instant Activation Endpoint (When Student Already Paid via UPI, FamPay, or Direct Transfer)
 */
app.post('/api/subscription/manual-activate', (req, res) => {
  try {
    const { userId, userEmail, userName, plan, amount, method, utr } = req.body;
    if (!userId || !plan) {
      return res.status(400).json({ error: 'userId and plan are required' });
    }

    const now = new Date().toISOString();
    const cleanAmount = Number(amount) || (plan === 'ultra_premium' ? 599 : 299);
    const cleanMethod = method || 'FamPay UPI';
    const paymentId = utr ? `upi_${utr}` : `pay_direct_${Date.now().toString(36)}`;

    // 1. Record payment
    const paymentsDb = loadPaymentsDb();
    paymentsDb.payments.unshift({
      id: paymentId,
      orderId: `manual_${Date.now().toString(36)}`,
      paymentId,
      userId,
      userName: userName || 'Student',
      userEmail: (userEmail || '').toLowerCase(),
      plan,
      amount: cleanAmount,
      currency: 'INR',
      status: 'captured',
      method: cleanMethod,
      createdAt: now,
      verified: true,
      isSandbox: false,
    });
    savePaymentsDb(paymentsDb);

    // 2. Update user subscription
    const trackingDb = loadTrackingDb();
    if (trackingDb.users[userId]) {
      const u = trackingDb.users[userId];
      (u as any).subscription = {
        plan,
        status: 'active',
        isDemo: false,
        activatedAt: now,
        amountPaid: cleanAmount,
        paymentMethod: cleanMethod,
        utrNumber: utr || undefined,
      };
      saveTrackingDb(trackingDb);
    }

    res.json({
      success: true,
      plan,
      amount: cleanAmount,
      paymentId,
      message: `Plan ${plan === 'ultra_premium' ? 'Ultra Master' : 'Focus Pro'} successfully activated!`,
    });
  } catch (err: any) {
    console.error('Error activating subscription manually:', err);
    res.status(500).json({ error: 'Failed to activate subscription' });
  }
});

/**
 * 9. Private Owner Earnings & Payment History (Server Portal Only)
 */
app.get('/api/admin/payments', (req, res) => {
  if (!isAuthorizedAdmin(req)) {
    return res.status(403).json({
      error: 'Access Denied: Private owner revenue portal.',
    });
  }

  try {
    const db = loadPaymentsDb();
    const keyId = process.env.RAZORPAY_KEY_ID?.trim();
    const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim();
    const isConfigured = Boolean(keyId && keySecret);

    res.json({
      success: true,
      isConfigured,
      isLive: Boolean(keyId && keyId.startsWith('rzp_live_')),
      keyIdPreview: keyId ? `${keyId.substring(0, 8)}...` : null,
      totalRevenueInr: db.totalRevenueInr,
      totalPaymentsCount: db.payments.length,
      payments: db.payments,
      lastUpdated: db.lastUpdated,
    });
  } catch (err: any) {
    console.error('Error in /api/admin/payments:', err);
    res.status(500).json({ error: 'Internal server error fetching payments' });
  }
});

/**
 * 10. Standalone Server Website Route
 * Serves the completely separate owner telemetry portal at /server and /admin
 * Completely isolated from the student website
 */
app.get(['/server', '/server/*', '/admin', '/admin/*'], (req, res) => {
  res.sendFile(path.resolve(__dirname, 'public', 'server-dashboard.html'));
});

// Initialize GoogleGenAI client with resilient key detection
function getAIClient(): GoogleGenAI | null {
  const key = process.env.GEMINI_API_KEY || process.env.API_KEY || '';
  if (!key) return null;
  return new GoogleGenAI({
    apiKey: key,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

// Academic knowledge generator fallback when API is disconnected or during network latency
function generateAcademicFallback(query: string, userProfile?: any): string {
  const q = (query || '').toLowerCase().trim();
  const exam = userProfile?.targetExam || 'Competitive Exam';

  if (q.includes('newton') || q.includes('second law') || q.includes('force')) {
    return `### Newton's Second Law of Motion\n\nNewton's Second Law states that the rate of change of linear momentum of a body is directly proportional to the applied net external force and takes place in the direction in which the force acts.\n\n**Mathematical Formulation:**\n$$\\vec{F}_{\\text{net}} = \\frac{d\\vec{p}}{dt}$$\n\nWhere linear momentum $\\vec{p} = m\\vec{v}$.\n\nFor a system of constant mass $m$ with respect to time:\n$$\\vec{F}_{\\text{net}} = \\frac{d(m\\vec{v})}{dt} = m\\frac{d\\vec{v}}{dt} = m\\vec{a}$$\n\n**SI Units & Dimensions:**\n- SI Unit: Newton (N) or $\\text{kg}\\cdot\\text{m}/\\text{s}^2$\n- Dimensions: $[M L T^{-2}]$\n\n**Key Exam Takeaway for ${exam}:**\nWhen dealing with variable mass systems (such as a rocket ejecting fuel at rate $dm/dt$ or a falling raindrop accumulating moisture), $\\vec{F}_{\\text{ext}} = m \\frac{d\\vec{v}}{dt} + \\vec{v}_{\\text{rel}} \\frac{dm}{dt}$. Never apply $F = ma$ blindly if mass varies!`;
  }

  if (q.includes('work-energy') || q.includes('work energy')) {
    return `### Work-Energy Theorem (Calculus Derivation)\n\nThe Work-Energy Theorem states that the net work done by all forces (conservative, non-conservative, internal, and external) acting on a particle equals the change in its kinetic energy:\n\n$$W_{\\text{net}} = \\Delta K = K_f - K_i$$\n\n**Step-by-Step Calculus Derivation:**\n1. By definition, work done by a variable force along displacement $dx$ is:\n   $$W = \\int_{x_i}^{x_f} F_{\\text{net}} \\, dx$$\n\n2. From Newton's Second Law, substitute $F_{\\text{net}} = m a = m \\frac{dv}{dt}$:\n   $$W = \\int_{x_i}^{x_f} m \\frac{dv}{dt} \\, dx$$\n\n3. Using the chain rule, $\\frac{dx}{dt} = v$, so $dx = v \\, dt$ or $\\frac{dv}{dt} dx = v \\, dv$:\n   $$W = \\int_{v_i}^{v_f} m v \\, dv$$\n\n4. Integrating with respect to velocity $v$:\n   $$W = m \\left[ \\frac{v^2}{2} \\right]_{v_i}^{v_f} = \\frac{1}{2}m v_f^2 - \\frac{1}{2}m v_i^2 = K_f - K_i = \\Delta K$$\n\n**Application Note for ${exam}:**\nThis theorem holds true in all inertial reference frames and is valid even when non-conservative forces (such as friction or drag) are present.`;
  }

  if (q.includes('quadratic') || q.includes('solve 2x^2') || q.includes('2x^2 - 7x + 3')) {
    return `### Step-by-Step Solution: $2x^2 - 7x + 3 = 0$\n\nGiven the quadratic equation:\n$$2x^2 - 7x + 3 = 0$$\n\n**Method 1: Factorization (Splitting the Middle Term)**\n1. Multiply the coefficient of $x^2$ ($a=2$) and constant ($c=3$): $a \\times c = 2 \\times 3 = 6$.\n2. Find two factors of $6$ that add up to $-7$: the numbers are $-6$ and $-1$.\n3. Split the middle term:\n   $$2x^2 - 6x - x + 3 = 0$$\n4. Factor by grouping:\n   $$2x(x - 3) - 1(x - 3) = 0$$\n   $$(2x - 1)(x - 3) = 0$$\n5. Solve for $x$:\n   - $2x - 1 = 0 \\implies x = 1/2$\n   - $x - 3 = 0 \\implies x = 3$\n\n**Method 2: Quadratic Formula**\n$$x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a} = \\frac{-(-7) \\pm \\sqrt{(-7)^2 - 4(2)(3)}}{2(2)} = \\frac{7 \\pm \\sqrt{49 - 24}}{4} = \\frac{7 \\pm 5}{4}$$\n- $x_1 = (7 + 5)/4 = 12/4 = 3$\n- $x_2 = (7 - 5)/4 = 2/4 = 1/2$\n\n**Final Solution:**\n$$x = 3 \\quad \\text{or} \\quad x = \\frac{1}{2}$$`;
  }

  if (q.includes('lenz') || q.includes('faraday') || q.includes('induction')) {
    return `### Lenz's Law and Conservation of Energy\n\n**Statement:**\nLenz's Law states that the polarity of induced electromotive force (EMF) is always such that it tends to produce an induced current whose magnetic field opposes the change in magnetic flux that produced it.\n\n**Mathematical Equation (Faraday-Lenz Law):**\n$$\\mathcal{E} = -\\frac{d\\Phi_B}{dt}$$\n\nThe negative sign explicitly represents Lenz's Law.\n\n**Connection to Conservation of Energy:**\n1. If the induced current aided the change in flux instead of opposing it, a small initial increase in flux would generate a current that creates even more flux.\n2. This positive feedback loop would cause flux and current to grow infinitely without external work, violating the First Law of Thermodynamics.\n3. Therefore, external mechanical work must be done against the opposing magnetic force to change the flux, and this mechanical work is converted directly into electrical energy.`;
  }

  if (q.includes('sn1') || q.includes('sn2')) {
    return `### Comparative Analysis: $S_N1$ vs $S_N2$ Reaction Mechanisms\n\n**1. Kinetics & Rate Law:**\n- **$S_N1$ (Substitution Nucleophilic Unimolecular):** Rate $= k[R-X]$. First-order kinetics, independent of nucleophile concentration.\n- **$S_N2$ (Substitution Nucleophilic Bimolecular):** Rate $= k[R-X][\\text{Nu}^-]$. Second-order kinetics.\n\n**2. Mechanism & Steps:**\n- **$S_N1$:** 2 steps. Step 1 (Rate Determining): Carbocation intermediate formation. Step 2: Nucleophilic attack.\n- **$S_N2$:** 1 concerted step with a pentacoordinate transition state.\n\n**3. Stereochemistry:**\n- **$S_N1$:** Racemization (with partial inversion due to front-side ion pairing).\n- **$S_N2$:** Complete Walden Inversion (backside attack).\n\n**4. Substrate Reactivity Order:**\n- **$S_N1$:** $3^\\circ > 2^\\circ > 1^\\circ > \\text{CH}_3$ (governed by carbocation stability).\n- **$S_N2$:** $\\text{CH}_3 > 1^\\circ > 2^\\circ > 3^\\circ$ (governed by steric hindrance).\n\n**5. Solvent Preference:**\n- **$S_N1$:** Polar protic solvents ($H_2O, EtOH$) to stabilize carbocation and leaving group.\n- **$S_N2$:** Polar aprotic solvents ($DMSO, DMF, \\text{acetone}$) to keep nucleophile unencumbered.`;
  }

  if (q.includes('schedule') || q.includes('routine') || q.includes('4-hour') || q.includes('evening')) {
    return `### Optimal 4-Hour Deep Study Protocol\n\n**Ultradian Rhythm Structure (50m Study + 10m Active Break):**\n\n1. **Block 1 (18:00 - 18:50): High-Cognitive Problem Solving**\n   - Subject: Mathematics / Numerical Physics\n   - Action: Solve 15-20 timed problems without looking at solutions.\n   - Break (18:50 - 19:00): Stand up, hydrate, zero screen exposure.\n\n2. **Block 2 (19:00 - 19:50): Conceptual Derivations & Mechanisms**\n   - Subject: Physical/Organic Chemistry or Mechanics\n   - Action: Derive formulas from blank paper (active recall).\n   - Break (19:50 - 20:00): Walk around, eye-relaxation.\n\n3. **Block 3 (20:00 - 20:50): Error Log Audit & High-Yield Revision**\n   - Subject: Target chapter PYQs (Previous Year Questions)\n   - Action: Re-solve previously flagged test mistakes.\n   - Break (20:50 - 21:00): Light snack (nuts/fruit), water.\n\n4. **Block 4 (21:00 - 21:50): Memory Consolidation**\n   - Subject: Factual Biology, Inorganic Chemistry, or Formula Sheets\n   - Action: Flashcards or active self-testing.\n   - Final 10m: Plan tomorrow's top 3 priorities before shutting down.`;
  }

  return `### Academic Conceptual Analysis & Guidance\n\n**Regarding Your Inquiry:** "${query}"\n\n1. **Core Fundamental Principles:**\n   - Identify the primary governing law, theorem, or axiom in your syllabus (${exam}).\n   - Clearly define boundary conditions, known parameters, and the target unknown variable.\n\n2. **Analytical & Mathematical Framework:**\n   - Formulate the governing equation using standard physical/mathematical notation.\n   - Isolate the unknown variable algebraically before substituting numerical values to avoid arithmetic errors.\n   - Verify dimensional consistency: ensure left-hand side dimensions equal right-hand side dimensions.\n\n3. **Exam Application & Error Prevention:**\n   - Categorize whether this problem tests single-concept recall or multi-topic integration.\n   - Always write out intermediate steps clearly on rough sheets rather than doing mental cross-multiplications.\n\nFeel free to ask a follow-up or provide specific numerical values for a step-by-step calculation.`;
}

// Helper to generate content with resilient fallback across verified active Gemini models
async function generateContentWithFallback(
  aiClient: GoogleGenAI,
  params: {
    contents: any;
    config?: any;
    timeoutMs?: number;
  }
) {
  // Use ultra-fast gemini-3.1-flash-lite as primary (verified ~1-3s latency), with gemini-3.8-flash as fallback
  const models = ['gemini-3.1-flash-lite', 'gemini-3.8-flash'];
  let lastErr: any = null;
  const timeoutMs = params.timeoutMs || 30000;

  for (const model of models) {
    try {
      const genPromise = aiClient.models.generateContent({
        model,
        contents: params.contents,
        config: params.config,
      });

      const timeoutPromise = new Promise((_, reject) =>
        setTimeout(() => reject(new Error(`Timeout on model ${model} after ${timeoutMs}ms`)), timeoutMs)
      );

      const response = (await Promise.race([genPromise, timeoutPromise])) as any;
      if (response && (response.text || response.candidates)) {
        return response;
      }
    } catch (err: any) {
      console.warn(`[Gemini Engine] Model ${model} failed (${err?.message || err}), attempting next model...`);
      lastErr = err;
    }
  }
  throw lastErr || new Error('All Gemini model candidates failed');
}

/**
 * AI Study Coach API Endpoint - Answers ANY Academic, Conceptual, or Exam Question
 */
app.post('/api/ai/coach', async (req, res) => {
  const { messages, userProfile, studyStats } = req.body || {};
  const lastUserMsg = (Array.isArray(messages) && messages.length > 0)
    ? (messages[messages.length - 1]?.content || '')
    : '';

  try {
    if (!messages || !Array.isArray(messages)) {
      return res.status(400).json({ error: 'Messages array is required' });
    }

    const aiClient = getAIClient();

    const systemPrompt = `You are "Focura AI Academic Coach & Universal Knowledge Mentor" — an elite educator, polymath, and competitive entrance exam specialist.

PRIME DIRECTIVE:
You MUST answer ANY question the student asks directly, thoroughly, and with academic rigor.
Whether the student asks:
- A STEM problem, derivation, equation, or concept (Physics, Chemistry, Mathematics, Biology, Computer Science, Engineering)
- A Commerce / Humanities question (Economics, Accountancy, Business, Law, History, Political Science, Philosophy, Literature)
- A Competitive Entrance Exam question or problem (JEE Main & Advanced, NEET UG, CBSE, CA Foundation, UPSC, etc.)
- A homework question, numerical calculation, formula derivation, or logic puzzle
- A study schedule, revision routine, or cognitive focus advice
- Any general inquiry or discussion

HOW TO ANSWER:
1. ANSWER THE EXACT QUESTION DIRECTLY:
   - Provide the answer immediately in the first paragraph.
   - If the student asks an academic concept or question (e.g. "What is momentum?", "Explain Carnot cycle", "Derive E=mc^2", "How does photosynthesis work?", "What is GDP?", "Solve 3x + 5 = 20"), explain it accurately from first principles. NEVER deflect, give vague self-help evasions, or convert an academic question into an irrelevant lecture about phone habits.
2. ACCURATE EQUATIONS AND MATHEMATICAL RIGOR:
   - Make all equations, formulas, chemical reactions, and dimensional units strictly accurate.
   - Use clean, standard notation (e.g., F = m * a, p = m * v, Delta G = Delta H - T * Delta S, int_a^b f(x) dx, tau = I * alpha).
   - If solving a numerical problem, show every step of algebraic manipulation, calculation, and correct SI units.
3. STRICT ZERO EMOJI POLICY:
   - Absolutely NO emojis under any circumstances (no stars, rockets, books, smileys, symbols, etc.). Maintain a clean, sophisticated, intellectual, and professional academic tone.
4. STUDENT CONTEXT (USE ONLY WHEN RELEVANT):
   - Student Name: ${userProfile?.name || 'Student'}
   - Academic Stream: ${userProfile?.stream?.toUpperCase() || 'SCIENCE'}
   - Target Examination: ${userProfile?.targetExam || 'Competitive Exam'}
   - Only reference their target exam or focus statistics if the student is explicitly asking for personalized study advice, exam strategy, or schedule optimization.`;

    if (!aiClient) {
      const fallbackReply = generateAcademicFallback(lastUserMsg, userProfile);
      return res.json({ reply: fallbackReply });
    }

    // Format chat contents for Gemini API:
    // Gemini multi-turn conversation must begin with a user turn and alternate.
    const contents: any[] = [];
    let startedWithUser = false;

    for (const msg of messages) {
      if (!startedWithUser && msg.role !== 'user') {
        continue; // skip leading model greeting
      }
      startedWithUser = true;
      contents.push({
        role: msg.role === 'user' ? 'user' : 'model',
        parts: [{ text: msg.content }],
      });
    }

    // Ensure at least one user content is present
    if (contents.length === 0) {
      contents.push({
        role: 'user',
        parts: [{ text: lastUserMsg || 'Hello' }],
      });
    }

    const response = await generateContentWithFallback(aiClient, {
      contents,
      config: {
        systemInstruction: systemPrompt,
        temperature: 0.6,
      },
      timeoutMs: 9000,
    });

    // Strip any residual emojis just in case
    let replyText = response.text || '';
    if (!replyText) {
      replyText = generateAcademicFallback(lastUserMsg, userProfile);
    } else {
      replyText = replyText.replace(/[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/gu, '');
    }
    return res.json({ reply: replyText });
  } catch (error: any) {
    console.warn('[AI Coach API Fallback Active]:', error?.message || error);
    const fallbackAnswer = generateAcademicFallback(lastUserMsg, userProfile);
    return res.json({ reply: fallbackAnswer });
  }
});

/**
 * AI Quiz Generator Endpoint - Trained on JEE, NEET, Boards, and Competitive Exam Patterns
 */
app.post('/api/ai/quiz', async (req, res) => {
  try {
    const {
      subject,
      topic,
      stream,
      examPattern = 'JEE Main & Advanced',
      difficulty = 'medium',
      questionCount = 5,
      randomSeed = Math.random().toString(36).substring(7),
    } = req.body;

    const count = Math.max(1, Math.min(10, Number(questionCount) || 5));
    const targetSubject = (subject || 'Physics').trim();
    const targetTopic = (topic || 'Core Chapter Concepts').trim();
    const targetPattern = (examPattern || 'JEE Main & Advanced').trim();
    const aiClient = getAIClient();

    if (!aiClient) {
      // Offline fallback quiz with real academic questions
      const fallbackQuestions = [
        {
          id: 'q1',
          examTag: `[${targetPattern}]`,
          question: `In ${targetSubject} (${targetTopic}), consider a uniform rigid body of mass M and radius R. What is the ratio of rotational kinetic energy to total kinetic energy for a solid sphere rolling without slipping on a horizontal surface?`,
          options: [
            '2/7',
            '5/7',
            '1/2',
            '2/5',
          ],
          correctIndex: 0,
          explanation: 'For a solid sphere, moment of inertia I = (2/5) M R^2. Total kinetic energy K_total = K_trans + K_rot = (1/2) M v^2 + (1/2) I omega^2. Since v = R omega, K_rot = (1/2)(2/5 M R^2)(v/R)^2 = (1/5) M v^2. Thus K_total = (1/2 + 1/5) M v^2 = (7/10) M v^2. The ratio K_rot / K_total = (1/5) / (7/10) = 2/7.',
        },
        {
          id: 'q2',
          examTag: `[${targetPattern}]`,
          question: `For a particle executing simple harmonic motion with amplitude A and angular frequency omega, at what displacement x from the mean position is the kinetic energy equal to three times the potential energy?`,
          options: [
            'x = A / 2',
            'x = A / sqrt(2)',
            'x = A / 4',
            'x = (A * sqrt(3)) / 2',
          ],
          correctIndex: 0,
          explanation: 'Potential energy U = (1/2) m omega^2 x^2. Kinetic energy K = (1/2) m omega^2 (A^2 - x^2). Setting K = 3U gives (1/2) m omega^2 (A^2 - x^2) = 3 * (1/2) m omega^2 x^2, leading to A^2 - x^2 = 3 x^2, or 4 x^2 = A^2. Hence, x = A / 2.',
        },
      ];

      return res.json({
        title: `${targetSubject} (${targetTopic}) - ${targetPattern} Practice Quiz`,
        subject: targetSubject,
        topic: targetTopic,
        examPattern: targetPattern,
        questions: fallbackQuestions.slice(0, count),
      });
    }

    const systemInstruction = `You are the Chief Academic Examination Architect and Question Paper Setter for premier competitive entrance exams:
- JEE Main & JEE Advanced (Physics, Chemistry, Mathematics)
- NEET UG (Biology, Chemistry, Physics)
- CBSE & State Board Standards (NCERT aligned)
- CA Foundation & Commerce Entrances (Accountancy, Economics, Mercantile Law)
- UPSC & Competitive General Examinations

CRITICAL MANDATORY RULES:
1. TEST ACTUAL CHAPTER CONTENT AND NUMERICALS, NOT STUDY STRATEGY:
   Every single question must directly test the academic subject matter, laws, equations, numerical problems, reactions, or theorems of the specific chapter "${targetTopic}" in "${targetSubject}".
   NEVER ask meta-questions about "how to study", "spaced repetition", "error notebooks", "revision technique", or "exam mindset". Questions must be genuine academic test problems found in real exam question papers.
2. ACCURATE EQUATIONS AND FORMULAS:
   Ensure all mathematical, physical, and chemical equations are strictly accurate. Use clean, clear mathematical text notation (e.g. I = (1/2) M R^2, tau = r x F = I alpha, Delta H = Delta U + P Delta V, integral_0^pi sin(x) dx = 2, k = (0.693 / t_{1/2})). Double check all algebraic steps and signs in options and explanations.
3. STRICT ZERO EMOJI POLICY:
   Do NOT include any emojis anywhere in questions, options, tags, or explanations.`;

    const examSpecificGuidance = targetPattern.includes('JEE')
      ? `JEE MAIN & ADVANCED GUIDELINES:
- Focus on conceptual rigor, mathematical formulation, graph analysis, numerical constraints, and multi-step derivations.
- Formulate realistic distractors based on common student calculation slips, sign mistakes, or wrong boundary values.
- Include an examTag like "[JEE Main Pattern]" or "[JEE Advanced]".`
      : targetPattern.includes('NEET')
      ? `NEET UG GUIDELINES:
- Deeply aligned with NCERT textbook concepts (line-by-line factual and conceptual precision in Physics, Chemistry, and Biology).
- Include biological pathways, physiological constants, or chemical reaction conditions.
- Include an examTag like "[NEET UG NCERT]" or "[NEET Assertion-Reason]".`
      : targetPattern.includes('Board')
      ? `BOARD EXAM GUIDELINES:
- Direct concept verification, definition application, derivation logic, and standard NCERT numericals.
- Include an examTag like "[Board Standard]".`
      : targetPattern.includes('CA') || targetPattern.includes('Commerce')
      ? `COMMERCE / CA GUIDELINES:
- Practical problems in accounting standards, journal debit/credit principles, economic elasticity, or contract laws.
- Include an examTag like "[CA Foundation Standard]".`
      : `COMPETITIVE EXAM GUIDELINES:
- Analytical problem solving, logical evaluation, and high-order academic thinking.
- Include an examTag like "[Competitive Exam Standard]".`;

    const userPrompt = `Generate an authentic academic practice test for the specific chapter "${targetTopic}" in "${targetSubject}":
- Target Subject: ${targetSubject}
- Specific Chapter / Topic: "${targetTopic}"
- Exam Pattern: ${targetPattern}
- Academic Stream: ${stream || 'Science'}
- Difficulty Level: ${difficulty}
- Total Questions: exactly ${count}
- Randomization Hash: ${randomSeed}

${examSpecificGuidance}

REQUIREMENTS:
1. Provide exactly ${count} questions testing the specific concepts/problems of "${targetTopic}".
2. For each question:
   - "id": a unique string (e.g. "q_1", "q_2")
   - "examTag": short badge string (e.g. "[JEE Main]", "[NEET UG]")
   - "question": clear, complete academic question statement with given numerical values or physical scenarios
   - "options": exactly 4 distinct, plausible options (array of 4 strings)
   - "correctIndex": integer 0, 1, 2, or 3 pointing to the correct option
   - "explanation": complete step-by-step mathematical derivation or scientific rationale showing all formulas, calculations, and units.
3. No emojis.

Output purely valid JSON conforming to this structure:
{
  "title": "${targetSubject} (${targetTopic}) - ${targetPattern} Practice Quiz",
  "subject": "${targetSubject}",
  "topic": "${targetTopic}",
  "examPattern": "${targetPattern}",
  "difficulty": "${difficulty}",
  "questions": [
    {
      "id": "q_1",
      "examTag": "[JEE Main]",
      "question": "Question statement...",
      "options": ["A", "B", "C", "D"],
      "correctIndex": 0,
      "explanation": "Step-by-step derivation..."
    }
  ]
}`;

    const response = await generateContentWithFallback(aiClient, {
      contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
      config: {
        systemInstruction,
        responseMimeType: 'application/json',
        temperature: 0.75,
      },
      timeoutMs: 35000,
    });

    let rawText = response.text || '';
    rawText = rawText.replace(/[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/gu, '');
    rawText = rawText.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();

    let parsed: any;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      const start = rawText.indexOf('{');
      const end = rawText.lastIndexOf('}');
      if (start !== -1 && end !== -1 && end > start) {
        parsed = JSON.parse(rawText.substring(start, end + 1));
      } else {
        throw new Error('Failed to parse quiz response');
      }
    }

    if (!parsed || !Array.isArray(parsed.questions) || parsed.questions.length === 0) {
      throw new Error('Invalid quiz format received');
    }

    // Sanitize and ensure format
    parsed.title = parsed.title || `${targetSubject} (${targetTopic}) - ${targetPattern} Practice Quiz`;
    parsed.subject = parsed.subject || targetSubject;
    parsed.topic = parsed.topic || targetTopic;
    parsed.examPattern = parsed.examPattern || targetPattern;
    parsed.difficulty = parsed.difficulty || difficulty;
    parsed.questions = parsed.questions.map((q: any, i: number) => ({
      id: q.id || `q_${i + 1}`,
      examTag: q.examTag || `[${targetPattern}]`,
      question: q.question || `Question ${i + 1}`,
      options: Array.isArray(q.options) && q.options.length >= 2 ? q.options : ['Option A', 'Option B', 'Option C', 'Option D'],
      correctIndex: typeof q.correctIndex === 'number' && q.correctIndex >= 0 && q.correctIndex < (q.options?.length || 4) ? q.correctIndex : 0,
      explanation: q.explanation || 'Review core chapter principles for complete derivation.',
    }));

    res.json(parsed);
  } catch (error: any) {
    console.warn('[AI Quiz Generation Fallback Active]:', error?.message || error);

    const targetSubject = (req.body?.subject || 'Physics').trim();
    const targetTopic = (req.body?.topic || 'Core Chapter Concepts').trim();
    const targetPattern = (req.body?.examPattern || 'JEE Main & Advanced').trim();

    const fallbackQuestions = getSubjectQuestionsFallback(targetSubject, targetTopic, targetPattern);

    res.json({
      title: `${targetSubject} (${targetTopic}) - ${targetPattern} Practice Quiz`,
      subject: targetSubject,
      topic: targetTopic,
      examPattern: targetPattern,
      questions: fallbackQuestions,
    });
  }
});

function getSubjectQuestionsFallback(subject: string, topic: string, pattern: string) {
  const s = (subject || '').toLowerCase();
  const tag = `[${pattern}]`;

  if (s.includes('chem')) {
    return [
      {
        id: 'fb_chem_1',
        examTag: tag,
        question: `For a chemical reaction at standard state, which thermodynamic condition guarantees that the reaction will be spontaneous at all temperatures?`,
        options: [
          'Delta H < 0 and Delta S > 0',
          'Delta H > 0 and Delta S > 0',
          'Delta H < 0 and Delta S < 0',
          'Delta H > 0 and Delta S < 0',
        ],
        correctIndex: 0,
        explanation: 'According to the Gibbs-Helmholtz equation, Delta G = Delta H - T * Delta S. For spontaneity, Delta G must be negative. When enthalpy change Delta H is negative (exothermic) and entropy change Delta S is positive, Delta G is negative regardless of temperature T in Kelvin.',
      },
      {
        id: 'fb_chem_2',
        examTag: tag,
        question: `What is the correct hybridization and molecular geometry of xenon tetrafluoride (XeF_4)?`,
        options: [
          'sp^3d^2 and Square Planar',
          'sp^3d and See-Saw',
          'sp^3 and Tetrahedral',
          'sp^3d^2 and Octahedral',
        ],
        correctIndex: 0,
        explanation: 'Xenon has 8 valence electrons. In XeF_4, it forms 4 single covalent bonds with fluorine atoms and retains 2 lone pairs. Steric number = 4 + 2 = 6, corresponding to sp^3d^2 hybridization. The 2 lone pairs occupy axial positions to minimize repulsions, giving a square planar geometry.',
      },
    ];
  }

  if (s.includes('math')) {
    return [
      {
        id: 'fb_math_1',
        examTag: tag,
        question: `Evaluate the definite integral: int_0^1 (1 / (1 + x^2)) dx.`,
        options: [
          'pi / 4',
          'pi / 2',
          '1',
          'ln(2)',
        ],
        correctIndex: 0,
        explanation: 'The antiderivative of 1 / (1 + x^2) is arctan(x). Evaluating from 0 to 1: arctan(1) - arctan(0) = pi / 4 - 0 = pi / 4.',
      },
      {
        id: 'fb_math_2',
        examTag: tag,
        question: `If a 2x2 matrix A has eigenvalues lambda_1 = 3 and lambda_2 = 5, what is the determinant and trace of matrix A?`,
        options: [
          'det(A) = 15, trace(A) = 8',
          'det(A) = 8, trace(A) = 15',
          'det(A) = 2, trace(A) = 8',
          'det(A) = 15, trace(A) = 2',
        ],
        correctIndex: 0,
        explanation: 'The determinant of a matrix is equal to the product of its eigenvalues: det(A) = 3 * 5 = 15. The trace of a matrix is equal to the sum of its eigenvalues: trace(A) = 3 + 5 = 8.',
      },
    ];
  }

  if (s.includes('bio')) {
    return [
      {
        id: 'fb_bio_1',
        examTag: tag,
        question: `During the light-independent reactions (Calvin Cycle) of photosynthesis, what is the primary CO2 acceptor molecule?`,
        options: [
          'Ribulose-1,5-bisphosphate (RuBP)',
          'Phosphoglyceric acid (PGA)',
          'Phosphoenolpyruvate (PEP)',
          'Oxaloacetic acid (OAA)',
        ],
        correctIndex: 0,
        explanation: 'In C3 plants, the 5-carbon compound ribulose-1,5-bisphosphate (RuBP) accepts CO2 catalyzed by RuBisCO to form an unstable 6-carbon intermediate which breaks into two molecules of 3-PGA.',
      },
      {
        id: 'fb_bio_2',
        examTag: tag,
        question: `In a dihybrid cross between two heterozygous individuals (AaBb x AaBb), what is the expected phenotypic ratio assuming independent assortment?`,
        options: [
          '9 : 3 : 3 : 1',
          '1 : 2 : 1',
          '3 : 1',
          '9 : 7',
        ],
        correctIndex: 0,
        explanation: 'Mendels Law of Independent Assortment predicts a phenotypic ratio of 9:3:3:1 for dominant-dominant, dominant-recessive, recessive-dominant, and recessive-recessive phenotypes in a standard dihybrid cross.',
      },
    ];
  }

  // Default Physics
  return [
    {
      id: 'fb_phys_1',
      examTag: tag,
      question: `In ${subject} (${topic}), consider a particle executing simple harmonic motion (SHM) with amplitude A. At what displacement from the mean position is the kinetic energy equal to the potential energy?`,
      options: [
        'x = A / sqrt(2)',
        'x = A / 2',
        'x = A / 4',
        'x = (A * sqrt(3)) / 2',
      ],
      correctIndex: 0,
      explanation: 'Potential energy U = (1/2) k x^2 and Kinetic energy K = (1/2) k (A^2 - x^2). Equating U = K gives (1/2) k x^2 = (1/2) k (A^2 - x^2), which simplifies to 2 x^2 = A^2, yielding x = A / sqrt(2).',
    },
    {
      id: 'fb_phys_2',
      examTag: tag,
      question: `What is the ratio of rotational kinetic energy to total kinetic energy for a solid cylinder rolling without slipping on a horizontal surface?`,
      options: [
        '1 / 3',
        '1 / 2',
        '2 / 5',
        '2 / 7',
      ],
      correctIndex: 0,
      explanation: 'For a solid cylinder, moment of inertia I = (1/2) M R^2. Rotational KE = (1/2) I omega^2 = (1/4) M v^2. Translational KE = (1/2) M v^2. Total KE = (3/4) M v^2. Ratio K_rot / K_total = (1/4) / (3/4) = 1/3.',
    },
  ];
}

// Mount Vite middleware in development or serve static in production
async function startServer() {
  const httpServer = http.createServer(app);

  const distPath = path.resolve(__dirname, 'dist');
  const indexHtmlPath = path.resolve(distPath, 'index.html');
  const hasDist = fs.existsSync(indexHtmlPath);
  const isProduction = process.env.NODE_ENV === 'production' && hasDist;

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const isHmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: isHmrDisabled ? false : { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distPath));
    app.all('/api/*', (req, res) => {
      res.status(404).json({ error: 'Endpoint not found' });
    });
    app.get('*', (req, res) => {
      res.sendFile(indexHtmlPath);
    });
  }

  httpServer.listen(Number(PORT), '0.0.0.0', () => {
    console.log(`Focura Fullstack Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
