import express from "express";
import cors from "cors";
import pg from "pg";
import crypto from "node:crypto";
import { Readable } from "node:stream";

const { Pool } = pg;
const app = express();
app.set("trust proxy", 1);

const allowedOrigins = (process.env.WEB_ORIGIN || "")
  .split(",")
  .map(x => x.trim())
  .filter(Boolean);

app.use(cors({
  origin(origin, cb) {
    // Non-browser clients have no Origin header and remain supported.
    if (!origin) return cb(null, true);
    if (allowedOrigins.includes(origin)) return cb(null, true);
    return cb(new Error("origin_not_allowed"));
  },
  allowedHeaders: ["Content-Type", "Authorization", "X-Collector-Token"],
  methods: ["GET", "POST", "PATCH", "OPTIONS"]
}));
app.use(express.json({ limit: "64kb" }));

const pool = process.env.DATABASE_URL
  ? new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.DATABASE_URL.includes("localhost")
        ? false
        : { rejectUnauthorized: false }
    })
  : null;

const collectorToken = process.env.COLLECTOR_TOKEN || "";
const adminPassword = process.env.ADMIN_PASSWORD || "";
const sessionSecret = process.env.ADMIN_SESSION_SECRET || "";
const githubActionsToken = process.env.GITHUB_ACTIONS_TOKEN || "";
const githubRepo = process.env.GITHUB_REPO || "Alexandrexicara/monitoramento-certo";
const githubWorkflow = process.env.GITHUB_WORKFLOW || "build-assistpro-monitor.yml";
const githubAndroidWorkflow = process.env.GITHUB_ANDROID_WORKFLOW || "build-assistpro-apk.yml";
const memory = [];
const collectorHits = new Map();
const loginAttempts = new Map();
const memoryEventIds = new Set();

const stamp = () => new Date().toISOString();

function timingSafeStringEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function rateLimit(map, key, max, windowMs) {
  const now = Date.now();
  const entry = map.get(key) || { start: now, count: 0 };
  if (now - entry.start >= windowMs) {
    entry.start = now;
    entry.count = 0;
  }
  entry.count += 1;
  map.set(key, entry);
  return entry.count <= max;
}

function requireCollector(req, res, next) {
  if (!collectorToken) return res.status(503).json({ error: "collector_not_configured" });
  if (!rateLimit(collectorHits, req.ip || "unknown", 120, 60_000)) {
    return res.status(429).json({ error: "collector_rate_limit" });
  }
  if (!timingSafeStringEqual(req.get("x-collector-token") || "", collectorToken)) {
    return res.status(401).json({ error: "invalid_collector_token" });
  }
  next();
}

function makeAdminToken(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", sessionSecret).update(body).digest("base64url");
  return body + "." + sig;
}

function requireAdmin(req, res, next) {
  if (!sessionSecret) return res.status(503).json({ error: "admin_session_secret_not_configured" });
  const raw = (req.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const [body, signature] = raw.split(".");
  if (!body || !signature) return res.status(401).json({ error: "admin_auth_required" });
  const expected = crypto.createHmac("sha256", sessionSecret).update(body).digest();
  const actual = Buffer.from(signature, "base64url");
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) {
    return res.status(401).json({ error: "invalid_admin_session" });
  }
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (payload.role !== "admin" || !payload.exp || payload.exp < Date.now()) {
      return res.status(401).json({ error: "admin_session_expired" });
    }
    req.admin = true;
    next();
  } catch {
    return res.status(401).json({ error: "invalid_admin_session" });
  }
}

function parseRound(body) {
  const multiplier = Number(body?.multiplier);
  if (!Number.isFinite(multiplier) || multiplier < 1 || multiplier > 1_000_000) return null;
  const occurredAt = body?.occurredAt && Number.isFinite(Date.parse(body.occurredAt))
    ? new Date(body.occurredAt).toISOString()
    : stamp();
  const source = String(body?.source || "manual").slice(0, 40);
  const eventId = body?.eventId ? String(body.eventId).slice(0, 100) : null;
  return { multiplier: Number(multiplier.toFixed(2)), source, occurredAt, eventId };
}

function metrics(rows) {
  const values = rows.map(x => Number(x.multiplier)).filter(Number.isFinite);
  if (!values.length) return { count: 0, average: null, median: null, above2: 0, above10: 0, last: null };
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  return {
    count: values.length,
    average: Number((values.reduce((a, b) => a + b, 0) / values.length).toFixed(2)),
    median: Number(median.toFixed(2)),
    above2: values.filter(x => x >= 2).length,
    above10: values.filter(x => x >= 10).length,
    last: values[0]
  };
}

async function insertRound(parsed) {
  const row = {
    id: crypto.randomUUID(),
    ...parsed,
    isPublic: false,
    publishedAt: null
  };
  if (pool) {
    const r = await pool.query(
      `insert into rounds(id,multiplier,source,occurred_at,event_id,is_public)
       values($1,$2,$3,$4,$5,false)
       on conflict (event_id) do nothing
       returning id,multiplier,source,occurred_at as "occurredAt",event_id as "eventId",is_public as "isPublic",published_at as "publishedAt"`,
      [row.id, row.multiplier, row.source, row.occurredAt, row.eventId]
    );
    if (r.rows[0]) return r.rows[0];
    const existing = await pool.query(
      `select id,multiplier,source,occurred_at as "occurredAt",event_id as "eventId",is_public as "isPublic",published_at as "publishedAt"
       from rounds where event_id=$1 limit 1`,
      [row.eventId]
    );
    return existing.rows[0] || null;
  }
  if (row.eventId && memoryEventIds.has(row.eventId)) {
    return memory.find(x => x.eventId === row.eventId) || null;
  }
  if (row.eventId) memoryEventIds.add(row.eventId);
  memory.unshift(row);
  memory.splice(5000);
  return row;
}

app.get("/api/health", async (_q, s) => {
  let database = "not_configured";
  if (pool) {
    try { await pool.query("select 1"); database = "connected"; }
    catch { database = "error"; }
  }
  s.json({ ok: true, service: "monitor-aviator-api", database, collectorConfigured: Boolean(collectorToken), adminConfigured: Boolean(adminPassword && sessionSecret), time: stamp() });
});

app.get("/api/status", async (_q, s) => {
  try {
    const n = pool
      ? (await pool.query("select count(*)::int n from rounds where is_public=true")).rows[0].n
      : memory.filter(x => x.isPublic).length;
    s.json({ ok: true, totalRounds: n, mode: pool ? "postgres" : "memory-demo" });
  } catch { s.status(500).json({ error: "database_error" }); }
});

app.post("/api/admin/login", (req, res) => {
  if (!adminPassword || !sessionSecret) return res.status(503).json({ error: "admin_not_configured" });
  const ip = req.ip || "unknown";
  if (!rateLimit(loginAttempts, ip, 10, 15 * 60 * 1000)) return res.status(429).json({ error: "too_many_login_attempts_try_later" });
  if (!timingSafeStringEqual(req.body?.password || "", adminPassword)) return res.status(401).json({ error: "invalid_password" });
  loginAttempts.delete(ip);
  res.json({ ok: true, token: makeAdminToken({ role: "admin", exp: Date.now() + 8 * 60 * 60 * 1000 }), expiresIn: 28800 });
});

app.get("/api/admin/me", requireAdmin, (_q, s) => s.json({ ok: true, role: "admin" }));
app.get("/api/admin/rounds", requireAdmin, async (q, s) => {
  try {
    const limit = Math.min(500, Math.max(1, Number(q.query.limit) || 200));
    const rows = pool
      ? (await pool.query('select id,multiplier,source,occurred_at as "occurredAt",event_id as "eventId",is_public as "isPublic",published_at as "publishedAt" from rounds order by occurred_at desc limit $1', [limit])).rows
      : memory.slice(0, limit);
    s.json({ rounds: rows });
  } catch { s.status(500).json({ error: "admin_read_failed" }); }
});
app.get("/api/admin/metrics", requireAdmin, async (_q, s) => {
  try {
    const rows = pool ? (await pool.query("select multiplier from rounds")).rows : memory;
    s.json(metrics(rows));
  } catch { s.status(500).json({ error: "admin_metrics_failed" }); }
});
app.post("/api/admin/rounds", requireAdmin, async (q, s) => {
  const parsed = parseRound({ ...q.body, source: q.body?.source || "admin-manual" });
  if (!parsed) return s.status(400).json({ error: "multiplier_must_be_number_gte_1" });
  try { s.status(201).json({ ok: true, round: await insertRound(parsed) }); }
  catch { s.status(500).json({ error: "save_failed" }); }
});
app.patch("/api/admin/rounds/:id/publication", requireAdmin, async (q, s) => {
  const publish = q.body?.isPublic;
  if (typeof publish !== "boolean") return s.status(400).json({ error: "isPublic_boolean_required" });
  try {
    if (pool) {
      const r = await pool.query('update rounds set is_public=$1,published_at=case when $1 then now() else null end where id=$2 returning id,is_public as "isPublic",published_at as "publishedAt"', [publish, q.params.id]);
      if (!r.rowCount) return s.status(404).json({ error: "round_not_found" });
      return s.json({ ok: true, round: r.rows[0] });
    }
    const row = memory.find(x => x.id === q.params.id);
    if (!row) return s.status(404).json({ error: "round_not_found" });
    row.isPublic = publish; row.publishedAt = publish ? stamp() : null;
    s.json({ ok: true, round: row });
  } catch { s.status(500).json({ error: "publication_update_failed" }); }
});

function githubRequestHeaders() {
  return {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${githubActionsToken}`,
    "X-GitHub-Api-Version": "2022-11-28"
  };
}

function buildTarget(q) {
  return q === "android" ? { workflow: githubAndroidWorkflow, artifact: "AssistPro-Monitor-Android" } : { workflow: githubWorkflow, artifact: "AssistPro-Monitor-Windows" };
}

app.post("/api/admin/builds", requireAdmin, async (q, s) => {
  if (!githubActionsToken) return s.status(503).json({ error: "github_actions_token_not_configured" });
  const target = buildTarget(q.body?.target);
  try {
    const response = await fetch(`https://api.github.com/repos/${githubRepo}/actions/workflows/${encodeURIComponent(target.workflow)}/dispatches`, {
      method: "POST",
      headers: { ...githubRequestHeaders(), "Content-Type": "application/json", "User-Agent": "monitor-aviator-api" },
      body: JSON.stringify({ ref: "main" })
    });
    if (!response.ok) return s.status(502).json({ error: "github_dispatch_failed", status: response.status });
    s.status(202).json({ ok: true, message: target.artifact === "AssistPro-Monitor-Android" ? "android_build_requested" : "windows_build_requested", workflow: target.workflow, repository: githubRepo });
  } catch { s.status(502).json({ error: "github_unreachable" }); }
});

app.get("/api/admin/builds/latest", requireAdmin, async (q, s) => {
  if (!githubActionsToken) return s.status(503).json({ error: "github_actions_token_not_configured" });
  const target = buildTarget(q.query.target);
  try {
    const response = await fetch(`https://api.github.com/repos/${githubRepo}/actions/workflows/${encodeURIComponent(target.workflow)}/runs?branch=main&per_page=20`, {
      headers: { ...githubRequestHeaders(), "User-Agent": "monitor-aviator-api" }
    });
    if (!response.ok) return s.status(502).json({ error: "github_runs_read_failed", status: response.status });
    const data = await response.json();
    const run = data.workflow_runs?.[0] || null;
    s.json(run ? {
      id: run.id, status: run.status, conclusion: run.conclusion,
      url: run.html_url, createdAt: run.created_at, updatedAt: run.updated_at,
      headSha: run.head_sha
    } : { status: "not_started", conclusion: null });
  } catch { s.status(502).json({ error: "github_unreachable" }); }
});

app.get("/api/admin/builds/artifact", requireAdmin, async (q, s) => {
  if (!githubActionsToken) return s.status(503).json({ error: "github_actions_token_not_configured" });
  const target = buildTarget(q.query.target);
  try {
    const runsResponse = await fetch(`https://api.github.com/repos/${githubRepo}/actions/workflows/${encodeURIComponent(target.workflow)}/runs?branch=main&status=success&per_page=10`, {
      headers: { ...githubRequestHeaders(), "User-Agent": "monitor-aviator-api" }
    });
    if (!runsResponse.ok) return s.status(502).json({ error: "github_runs_read_failed", status: runsResponse.status });
    const runs = await runsResponse.json();
    const run = runs.workflow_runs?.[0];
    if (!run) return s.status(404).json({ error: "successful_build_not_found" });
    const artifactsResponse = await fetch(`https://api.github.com/repos/${githubRepo}/actions/runs/${run.id}/artifacts`, {
      headers: { ...githubRequestHeaders(), "User-Agent": "monitor-aviator-api" }
    });
    if (!artifactsResponse.ok) return s.status(502).json({ error: "github_artifacts_read_failed", status: artifactsResponse.status });
    const artifacts = await artifactsResponse.json();
    const artifact = artifacts.artifacts?.find(x => !x.expired && x.name === target.artifact) || artifacts.artifacts?.find(x => !x.expired);
    if (!artifact) return s.status(404).json({ error: "windows_artifact_not_found" });
    const download = await fetch(`https://api.github.com/repos/${githubRepo}/actions/artifacts/${artifact.id}/zip`, {
      headers: { ...githubRequestHeaders(), "User-Agent": "monitor-aviator-api" }
    });
    if (!download.ok || !download.body) return s.status(502).json({ error: "github_artifact_download_failed", status: download.status });
    s.setHeader("Content-Type", "application/zip");
    s.setHeader("Content-Disposition", `attachment; filename="${target.artifact}.zip"`);
    Readable.fromWeb(download.body).pipe(s);
  } catch { s.status(502).json({ error: "github_unreachable" }); }
});

app.post("/api/rounds", requireCollector, async (q, s) => {
  const parsed = parseRound(q.body);
  if (!parsed) return s.status(400).json({ error: "multiplier_must_be_number_gte_1" });
  try { s.status(201).json({ ok: true, round: await insertRound(parsed) }); }
  catch { s.status(500).json({ error: "save_failed" }); }
});

app.get("/api/rounds", async (q, s) => {
  const n = Math.min(500, Math.max(1, Number(q.query.limit) || 100));
  try {
    const rows = pool
      ? (await pool.query('select id,multiplier,source,occurred_at as "occurredAt" from rounds where is_public=true order by occurred_at desc limit $1', [n])).rows
      : memory.filter(x => x.isPublic).slice(0, n);
    s.json({ rounds: rows });
  } catch { s.status(500).json({ error: "read_failed" }); }
});

app.get("/api/metrics", async (_q, s) => {
  try {
    const rows = pool
      ? (await pool.query("select multiplier from rounds where is_public=true order by occurred_at desc limit 500")).rows
      : memory.filter(x => x.isPublic);
    s.json(metrics(rows));
  } catch { s.status(500).json({ error: "metrics_failed" }); }
});

app.get("/", (_q, s) => s.redirect("/api/health"));

const start = async () => {
  if (pool) {
    await pool.query(`
      create table if not exists rounds(
        id uuid primary key,
        multiplier numeric(12,2) not null check(multiplier>=1),
        source varchar(40) not null default 'manual',
        occurred_at timestamptz not null default now()
      );
      alter table rounds add column if not exists is_public boolean not null default false;
      alter table rounds add column if not exists published_at timestamptz;
      alter table rounds add column if not exists event_id varchar(100);
      create unique index if not exists rounds_event_id_uidx on rounds(event_id) where event_id is not null;
      create index if not exists rounds_occurred_at_idx on rounds(occurred_at desc);
      create index if not exists rounds_public_occurred_at_idx on rounds(is_public,occurred_at desc);
    `);
  }
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log("Monitor Aviator API listening on " + port));
};

start().catch(e => { console.error("Startup failed", e); process.exit(1); });
