import { createServer } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { MongoClient, ObjectId } from "mongodb";
import { v2 as cloudinary } from "cloudinary";
import { Resend } from "resend";

const port = Number(process.env.LOCAL_API_PORT || 8788);
const appUrl = process.env.APP_URL || "http://127.0.0.1:5173";
const allowedOrigins = new Set([appUrl, "http://127.0.0.1:5173", "http://localhost:5173"]);
const allPermissions = ["leads", "packages", "customers", "groups", "flights", "messages", "manage_users"];
const collectionPermission = { leads: "leads", packages: "packages", customers: "customers", groups: "groups", flights: "flights" };
const authAttempts = new Map();

if (!process.env.MONGODB_URI || !process.env.CLOUDINARY_URL) throw new Error("MONGODB_URI and CLOUDINARY_URL are required in .env.local");
const cloudinaryUrl = new URL(process.env.CLOUDINARY_URL);
cloudinary.config({ cloud_name: cloudinaryUrl.hostname, api_key: decodeURIComponent(cloudinaryUrl.username), api_secret: decodeURIComponent(cloudinaryUrl.password), secure: true });
const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;
const mailFrom = process.env.EMAIL_FROM || "Ayan Holidays <onboarding@resend.dev>";

const client = new MongoClient(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 8000 });
await client.connect();
const db = client.db(process.env.MONGODB_DB || "ayan_holidays_crm");
await db.collection("users").createIndex({ email: 1 }, { unique: true });
await db.collection("sessions").createIndex({ tokenHash: 1 }, { unique: true });
await db.collection("sessions").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
await db.collection("password_tokens").createIndex({ tokenHash: 1 }, { unique: true });
await db.collection("password_tokens").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
for (const name of Object.keys(collectionPermission)) await db.collection(name).createIndex({ id: 1 }, { unique: true });

function json(res, status, value, origin, extraHeaders = {}) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "access-control-allow-origin": origin || appUrl,
    "access-control-allow-credentials": "true",
    "access-control-allow-methods": "GET,POST,PATCH,DELETE,OPTIONS",
    "access-control-allow-headers": "content-type",
    "cache-control": "no-store",
    vary: "origin",
    ...extraHeaders,
  });
  res.end(JSON.stringify(value));
}

async function readJson(req) {
  const chunks = []; let size = 0;
  for await (const chunk of req) { size += chunk.length; if (size > 12_000_000) throw new Error("Request is too large"); chunks.push(chunk); }
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}
function cookies(req) { return Object.fromEntries(String(req.headers.cookie || "").split(";").map(v => v.trim()).filter(Boolean).map(v => { const i = v.indexOf("="); return [v.slice(0, i), decodeURIComponent(v.slice(i + 1))]; })); }
function tokenHash(token) { return createHash("sha256").update(token).digest("hex"); }
function cleanEmail(value) { return String(value || "").trim().toLowerCase(); }
function safeUser(user) { return { id: String(user._id), name: user.name, email: user.email, role: user.role, permissions: user.role === "super_admin" ? allPermissions : (user.permissions || []), status: user.status }; }
function hasPermission(user, permission) { return user?.role === "super_admin" || user?.permissions?.includes(permission); }
function escapeHtml(value) { return String(value || "").replace(/[&<>'"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" }[c])); }
function authKey(req, email, purpose) { return `${purpose}:${req.socket.remoteAddress || "local"}:${cleanEmail(email)}`; }
function rateLimited(key) { const now=Date.now(); const recent=(authAttempts.get(key)||[]).filter(time=>now-time<15*60_000); authAttempts.set(key,recent); return recent.length>=5; }
function recordAttempt(key) { authAttempts.set(key,[...(authAttempts.get(key)||[]),Date.now()]); }

async function getUser(req) {
  const raw = cookies(req).ayan_session;
  if (!raw) return null;
  const session = await db.collection("sessions").findOne({ tokenHash: tokenHash(raw), expiresAt: { $gt: new Date() } });
  if (!session) return null;
  return db.collection("users").findOne({ _id: session.userId, status: "active" });
}
async function sendMail({ to, subject, html }) {
  if (!resend) throw new Error("Resend is not configured");
  const result = await resend.emails.send({ from: mailFrom, to, subject, html });
  if (result.error) throw new Error(result.error.message || "Email delivery failed");
  return result.data;
}
async function createAccessToken(userId, purpose, hours) {
  const token = randomBytes(32).toString("hex");
  await db.collection("password_tokens").deleteMany({ userId, purpose });
  await db.collection("password_tokens").insertOne({ userId, purpose, tokenHash: tokenHash(token), createdAt: new Date(), expiresAt: new Date(Date.now() + hours * 3600_000) });
  return token;
}

const server = createServer(async (req, res) => {
  const origin = req.headers.origin;
  if (origin && !allowedOrigins.has(origin)) return json(res, 403, { error: "Origin not allowed" }, "null");
  if (req.method === "OPTIONS") return json(res, 204, {}, origin);
  const url = new URL(req.url || "/", `http://127.0.0.1:${port}`);
  try {
    if (req.method === "GET" && url.pathname === "/api/health") {
      await db.command({ ping: 1 });
      const cloud = await cloudinary.api.ping();
      return json(res, 200, { mongodb: "connected", cloudinary: cloud.status === "ok" ? "connected" : "unavailable", resend: resend ? "configured" : "unavailable" }, origin);
    }
    if (req.method === "POST" && url.pathname === "/api/auth/login") {
      const body = await readJson(req); const email = cleanEmail(body.email);
      const key=authKey(req,email,"login");
      if(rateLimited(key)) return json(res,429,{error:"Too many sign-in attempts. Try again in 15 minutes."},origin);
      const user = await db.collection("users").findOne({ email });
      if (!user?.passwordHash || user.status !== "active" || !(await bcrypt.compare(String(body.password || ""), user.passwordHash))) { recordAttempt(key); return json(res, 401, { error: "Invalid email or password" }, origin); }
      authAttempts.delete(key);
      const token = randomBytes(32).toString("hex");
      await db.collection("sessions").insertOne({ userId: user._id, tokenHash: tokenHash(token), createdAt: new Date(), expiresAt: new Date(Date.now() + 7 * 86400_000) });
      await db.collection("users").updateOne({ _id: user._id }, { $set: { lastLoginAt: new Date() } });
      return json(res, 200, { user: safeUser(user) }, origin, { "set-cookie": `ayan_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800` });
    }
    if (req.method === "POST" && url.pathname === "/api/auth/logout") {
      const raw = cookies(req).ayan_session;
      if (raw) await db.collection("sessions").deleteOne({ tokenHash: tokenHash(raw) });
      return json(res, 200, { ok: true }, origin, { "set-cookie": "ayan_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0" });
    }
    if (req.method === "GET" && url.pathname === "/api/auth/me") {
      const user = await getUser(req);
      return user ? json(res, 200, { user: safeUser(user) }, origin) : json(res, 401, { error: "Not signed in" }, origin);
    }
    if (req.method === "POST" && url.pathname === "/api/auth/forgot") {
      const body = await readJson(req); const key=authKey(req,body.email,"forgot");
      if(rateLimited(key)) return json(res,429,{error:"Too many reset requests. Try again in 15 minutes."},origin);
      recordAttempt(key); const user = await db.collection("users").findOne({ email: cleanEmail(body.email), status: "active" });
      if (user) {
        const token = await createAccessToken(user._id, "reset", 1);
        await sendMail({ to: user.email, subject: "Reset your Ayan Holidays CRM password", html: `<p>Hello ${escapeHtml(user.name)},</p><p>Use the secure link below within one hour to reset your password.</p><p><a href="${appUrl}/?reset=${token}">Reset password</a></p><p>If you did not request this, ignore this email.</p>` });
      }
      return json(res, 200, { ok: true, message: "If the account exists, a reset link has been sent." }, origin);
    }
    if (req.method === "POST" && ["/api/auth/reset", "/api/auth/accept-invite"].includes(url.pathname)) {
      const body = await readJson(req); const purpose = url.pathname.endsWith("accept-invite") ? "invite" : "reset";
      if (String(body.password || "").length < 10) return json(res, 400, { error: "Password must be at least 10 characters" }, origin);
      const token = await db.collection("password_tokens").findOne({ tokenHash: tokenHash(String(body.token || "")), purpose, expiresAt: { $gt: new Date() } });
      if (!token) return json(res, 400, { error: "This link is invalid or expired" }, origin);
      const passwordHash = await bcrypt.hash(String(body.password), 12);
      await db.collection("users").updateOne({ _id: token.userId }, { $set: { passwordHash, status: "active", updatedAt: new Date() } });
      await db.collection("password_tokens").deleteMany({ userId: token.userId });
      await db.collection("sessions").deleteMany({ userId: token.userId });
      return json(res, 200, { ok: true }, origin);
    }

    const user = await getUser(req);
    if (!user) return json(res, 401, { error: "Authentication required" }, origin);

    if (req.method === "GET" && url.pathname === "/api/bootstrap") {
      const result = { leads: [], flights: [], customers: [], groups: [], packages: [] };
      await Promise.all(Object.entries(collectionPermission).map(async ([name, permission]) => { if (hasPermission(user, permission)) result[name] = await db.collection(name).find({}, { projection: { _id: 0 } }).sort({ id: 1 }).toArray(); }));
      return json(res, 200, result, origin);
    }
    if (req.method === "GET" && url.pathname === "/api/staff") {
      if (!hasPermission(user, "manage_users")) return json(res, 403, { error: "User management access required" }, origin);
      const users = await db.collection("users").find({}, { projection: { passwordHash: 0 } }).sort({ createdAt: 1 }).toArray();
      return json(res, 200, { users: users.map(safeUser) }, origin);
    }
    if (req.method === "POST" && url.pathname === "/api/staff") {
      if (!hasPermission(user, "manage_users")) return json(res, 403, { error: "User management access required" }, origin);
      const body = await readJson(req); const email = cleanEmail(body.email); const permissions = (Array.isArray(body.permissions) ? body.permissions : []).filter(v => allPermissions.includes(v) && v !== "manage_users");
      if (!email || !body.name) return json(res, 400, { error: "Name and email are required" }, origin);
      const record = { name: String(body.name).trim(), email, role: body.role === "admin" ? "admin" : "staff", permissions, status: "invited", createdAt: new Date(), updatedAt: new Date(), invitedBy: user._id };
      const inserted = await db.collection("users").insertOne(record);
      const token = await createAccessToken(inserted.insertedId, "invite", 72);
      let emailSent = true; let emailError = "";
      try { await sendMail({ to: email, subject: "You are invited to Ayan Holidays CRM", html: `<p>Hello ${escapeHtml(record.name)},</p><p>You have been invited as ${escapeHtml(record.role)}. Set your password within 72 hours:</p><p><a href="${appUrl}/?invite=${token}">Accept invitation</a></p>` }); } catch (error) { emailSent = false; emailError = error instanceof Error ? error.message : "Email delivery failed"; }
      return json(res, 201, { user: safeUser({ ...record, _id: inserted.insertedId }), emailSent, emailError }, origin);
    }
    const staffMatch = url.pathname.match(/^\/api\/staff\/([a-f0-9]{24})$/);
    if (req.method === "PATCH" && staffMatch) {
      if (!hasPermission(user, "manage_users")) return json(res, 403, { error: "User management access required" }, origin);
      const body = await readJson(req); const targetId = new ObjectId(staffMatch[1]); const target = await db.collection("users").findOne({ _id: targetId });
      if (!target || target.role === "super_admin") return json(res, 400, { error: "The super admin account cannot be changed here" }, origin);
      const permissions = (Array.isArray(body.permissions) ? body.permissions : []).filter(v => allPermissions.includes(v) && v !== "manage_users");
      await db.collection("users").updateOne({ _id: targetId }, { $set: { role: body.role === "admin" ? "admin" : "staff", permissions, status: body.status === "disabled" ? "disabled" : target.status, updatedAt: new Date() } });
      const updated = await db.collection("users").findOne({ _id: targetId });
      return json(res, 200, { user: safeUser(updated) }, origin);
    }
    if (req.method === "POST" && url.pathname === "/api/notifications/email") {
      if (!hasPermission(user, "messages")) return json(res, 403, { error: "Messaging access required" }, origin);
      const body = await readJson(req);
      if (!body.to || !body.subject || !body.message) return json(res, 400, { error: "Recipient, subject and message are required" }, origin);
      const sent = await sendMail({ to: cleanEmail(body.to), subject: String(body.subject), html: `<div style="font-family:Arial,sans-serif;line-height:1.6"><p>${escapeHtml(body.message).replace(/\n/g, "<br>")}</p><hr><small>Ayan Holidays Pvt. Ltd.</small></div>` });
      return json(res, 200, { ok: true, id: sent?.id }, origin);
    }
    const match = url.pathname.match(/^\/api\/(leads|flights|customers|groups)$/);
    if (req.method === "POST" && match) {
      if (!hasPermission(user, collectionPermission[match[1]])) return json(res, 403, { error: "You do not have access to this section" }, origin);
      const body = await readJson(req); const record = { ...body, id: body.id || Date.now(), createdAt: new Date(), updatedAt: new Date(), createdBy: user._id };
      await db.collection(match[1]).insertOne(record); const { _id, createdBy, ...saved } = record;
      return json(res, 201, saved, origin);
    }
    if (req.method === "POST" && url.pathname === "/api/packages") {
      if (!hasPermission(user, "packages")) return json(res, 403, { error: "Package access required" }, origin);
      const body = await readJson(req); let image = body.image || "";
      if (body.imageData) { const uploaded = await cloudinary.uploader.upload(body.imageData, { folder: "ayan-holidays/packages", resource_type: "image", public_id: `${Date.now()}-${randomUUID().slice(0, 8)}` }); image = uploaded.secure_url; }
      const record = { id: body.id || Date.now(), title: body.title, location: body.location, days: body.days, price: body.price, tag: body.tag || "New", description: body.description || "", image, createdAt: new Date(), createdBy: user._id };
      await db.collection("packages").insertOne(record); const { _id, createdBy, ...saved } = record;
      return json(res, 201, saved, origin);
    }
    return json(res, 404, { error: "Not found" }, origin);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unexpected error";
    console.error("Local API error:", message);
    const status = message.includes("duplicate key") ? 409 : 500;
    return json(res, status, { error: status === 409 ? "A user or record with that value already exists" : message }, origin);
  }
});

server.listen(port, "127.0.0.1", () => console.log(`Ayan local API ready on http://127.0.0.1:${port}`));
const shutdown = async () => { server.close(); await client.close(); process.exit(0); };
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
