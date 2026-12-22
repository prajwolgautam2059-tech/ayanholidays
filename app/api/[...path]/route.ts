import { travelAction } from "../travel";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { v2 as cloudinary } from "cloudinary";
import { MongoClient, ObjectId, type Db, type WithId, type Document } from "mongodb";
import { NextRequest, NextResponse } from "next/server";
import { Resend } from "resend";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type CrmUser = WithId<Document> & {
  name: string;
  email: string;
  passwordHash?: string;
  role: "super_admin" | "admin" | "staff";
  permissions?: string[];
  status: "active" | "invited" | "disabled";
};

const allPermissions = ["leads", "packages", "customers", "groups", "flights", "messages", "manage_users"];
const collectionPermission: Record<string, string> = { leads: "leads", packages: "packages", customers: "customers", groups: "groups", flights: "flights" };
const authAttempts = new Map<string, number[]>();
let databasePromise: Promise<Db> | undefined;

function getDatabase() {
  if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI is not configured");
  databasePromise ??= new MongoClient(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 8000 }).connect().then(async client => {
    const db = client.db(process.env.MONGODB_DB || "ayan_holidays_crm");
    await Promise.all([
      db.collection("users").createIndex({ email: 1 }, { unique: true }),
      db.collection("sessions").createIndex({ tokenHash: 1 }, { unique: true }),
      db.collection("sessions").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
      db.collection("password_tokens").createIndex({ tokenHash: 1 }, { unique: true }),
      db.collection("password_tokens").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
      ...Object.keys(collectionPermission).map(name => db.collection(name).createIndex({ id: 1 }, { unique: true })),
    ]);
    return db;
  }).catch(error => { databasePromise = undefined; throw error; });
  return databasePromise;
}

function getCloudinary() {
  if (!process.env.CLOUDINARY_URL) throw new Error("CLOUDINARY_URL is not configured");
  const url = new URL(process.env.CLOUDINARY_URL);
  cloudinary.config({ cloud_name: url.hostname, api_key: decodeURIComponent(url.username), api_secret: decodeURIComponent(url.password), secure: true });
  return cloudinary;
}

function cleanEmail(value: unknown) { return String(value || "").trim().toLowerCase(); }
function hashToken(token: string) { return createHash("sha256").update(token).digest("hex"); }
function escapeHtml(value: unknown) { return String(value || "").replace(/[&<>'"]/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" }[character]!)); }
function safeUser(user: CrmUser) { return { id: String(user._id), name: user.name, email: user.email, role: user.role, permissions: user.role === "super_admin" ? allPermissions : (user.permissions || []), status: user.status }; }
function hasPermission(user: CrmUser | null, permission: string) { return user?.role === "super_admin" || Boolean(user?.permissions?.includes(permission)); }
function sessionCookie(token: string, request: NextRequest, maxAge: number) { return `ayan_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${request.nextUrl.protocol === "https:" ? "; Secure" : ""}`; }
function rateKey(request: NextRequest, email: unknown, purpose: string) { return `${purpose}:${request.headers.get("x-forwarded-for")?.split(",")[0] || "local"}:${cleanEmail(email)}`; }
function publicAppUrl(request: NextRequest) { const configured = process.env.APP_URL; return configured && !configured.includes("127.0.0.1") && !configured.includes("localhost") ? configured.replace(/\/$/, "") : request.nextUrl.origin; }
function isRateLimited(key: string) { const now = Date.now(); const recent = (authAttempts.get(key) || []).filter(time => now - time < 15 * 60_000); authAttempts.set(key, recent); return recent.length >= 5; }
function recordAttempt(key: string) { authAttempts.set(key, [...(authAttempts.get(key) || []), Date.now()]); }
function errorResponse(error: unknown) {
  const message = error instanceof Error ? error.message : "Unexpected error";
  console.error("CRM API error:", message);
  if (message.includes("duplicate key")) return NextResponse.json({ error: "A user or record with that value already exists" }, { status: 409 });
  return NextResponse.json({ error: message }, { status: 500 });
}

async function currentUser(request: NextRequest, db: Db) {
  const raw = request.cookies.get("ayan_session")?.value;
  if (!raw) return null;
  const session = await db.collection("sessions").findOne({ tokenHash: hashToken(raw), expiresAt: { $gt: new Date() } });
  if (!session) return null;
  return db.collection<CrmUser>("users").findOne({ _id: session.userId, status: "active" });
}

async function sendMail(request: NextRequest, values: { to: string; subject: string; html: string }) {
  if (!process.env.RESEND_API_KEY) throw new Error("RESEND_API_KEY is not configured");
  const result = await new Resend(process.env.RESEND_API_KEY).emails.send({ from: process.env.EMAIL_FROM || "Ayan Holidays <onboarding@resend.dev>", ...values });
  if (result.error) throw new Error(result.error.message || "Email delivery failed");
  return result.data;
}

async function createAccessToken(db: Db, userId: ObjectId, purpose: "invite" | "reset", hours: number) {
  const token = randomBytes(32).toString("hex");
  await db.collection("password_tokens").deleteMany({ userId, purpose });
  await db.collection("password_tokens").insertOne({ userId, purpose, tokenHash: hashToken(token), createdAt: new Date(), expiresAt: new Date(Date.now() + hours * 3_600_000) });
  return token;
}

async function handler(request: NextRequest, path: string[]) {
  const route = path.join("/");
  try {
    if (request.method === "GET" && route === "health") {
      const [mongoResult, cloudResult] = await Promise.allSettled([
        getDatabase().then(db => db.command({ ping: 1 })),
        Promise.resolve().then(() => getCloudinary().api.ping()),
      ]);
      return NextResponse.json({
        mongodb: mongoResult.status === "fulfilled" ? "connected" : "offline",
        cloudinary: cloudResult.status === "fulfilled" && cloudResult.value.status === "ok" ? "connected" : "offline",
        resend: process.env.RESEND_API_KEY ? "configured" : "offline",
      });
    }
    const db = await getDatabase();

    if (request.method === "POST" && route === "auth/login") {
      const body = await request.json() as Record<string, any>; const email = cleanEmail(body.email); const key = rateKey(request, email, "login");
      if (isRateLimited(key)) return NextResponse.json({ error: "Too many sign-in attempts. Try again in 15 minutes." }, { status: 429 });
      const user = await db.collection<CrmUser>("users").findOne({ email });
      if (!user?.passwordHash || user.status !== "active" || !(await bcrypt.compare(String(body.password || ""), user.passwordHash))) { recordAttempt(key); return NextResponse.json({ error: "Invalid email or password" }, { status: 401 }); }
      authAttempts.delete(key);
      const token = randomBytes(32).toString("hex");
      await db.collection("sessions").insertOne({ userId: user._id, tokenHash: hashToken(token), createdAt: new Date(), expiresAt: new Date(Date.now() + 7 * 86_400_000) });
      await db.collection("users").updateOne({ _id: user._id }, { $set: { lastLoginAt: new Date() } });
      return NextResponse.json({ user: safeUser(user) }, { headers: { "set-cookie": sessionCookie(token, request, 604800) } });
    }
    if (request.method === "POST" && route === "auth/logout") {
      const raw = request.cookies.get("ayan_session")?.value;
      if (raw) await db.collection("sessions").deleteOne({ tokenHash: hashToken(raw) });
      return NextResponse.json({ ok: true }, { headers: { "set-cookie": sessionCookie("", request, 0) } });
    }
    if (request.method === "GET" && route === "auth/me") {
      const user = await currentUser(request, db);
      return user ? NextResponse.json({ user: safeUser(user) }) : NextResponse.json({ error: "Not signed in" }, { status: 401 });
    }
    if (request.method === "POST" && route === "auth/forgot") {
      const body = await request.json() as Record<string, any>; const key = rateKey(request, body.email, "forgot");
      if (isRateLimited(key)) return NextResponse.json({ error: "Too many reset requests. Try again in 15 minutes." }, { status: 429 });
      recordAttempt(key);
      const user = await db.collection<CrmUser>("users").findOne({ email: cleanEmail(body.email), status: "active" });
      if (user) {
        const token = await createAccessToken(db, user._id, "reset", 1); const appUrl = publicAppUrl(request);
        await sendMail(request, { to: user.email, subject: "Reset your Ayan Holidays CRM password", html: `<p>Hello ${escapeHtml(user.name)},</p><p>Use this secure link within one hour:</p><p><a href="${appUrl}/?reset=${token}">Reset password</a></p>` });
      }
      return NextResponse.json({ ok: true, message: "If the account exists, a reset link has been sent." });
    }
    if (request.method === "POST" && ["auth/reset", "auth/accept-invite"].includes(route)) {
      const body = await request.json() as Record<string, any>; const purpose = route.endsWith("accept-invite") ? "invite" : "reset";
      if (String(body.password || "").length < 10) return NextResponse.json({ error: "Password must be at least 10 characters" }, { status: 400 });
      const token = await db.collection("password_tokens").findOne({ tokenHash: hashToken(String(body.token || "")), purpose, expiresAt: { $gt: new Date() } });
      if (!token) return NextResponse.json({ error: "This link is invalid or expired" }, { status: 400 });
      await db.collection("users").updateOne({ _id: token.userId }, { $set: { passwordHash: await bcrypt.hash(String(body.password), 12), status: "active", updatedAt: new Date() } });
      await Promise.all([db.collection("password_tokens").deleteMany({ userId: token.userId }), db.collection("sessions").deleteMany({ userId: token.userId })]);
      return NextResponse.json({ ok: true });
    }

    const user = await currentUser(request, db);
    if (!user) return NextResponse.json({ error: "Authentication required" }, { status: 401 });

    if (request.method === "GET" && route === "bootstrap") {
      const result: Record<string, Document[]> = { leads: [], flights: [], customers: [], groups: [], packages: [] };
      await Promise.all(Object.entries(collectionPermission).map(async ([name, permission]) => { if (hasPermission(user, permission)) result[name] = await db.collection(name).find({}, { projection: { _id: 0 } }).sort({ id: 1 }).toArray(); }));
      return NextResponse.json(result);
    }
    if (request.method === "GET" && route === "staff") {
      if (!hasPermission(user, "manage_users")) return NextResponse.json({ error: "User management access required" }, { status: 403 });
      const users = await db.collection<CrmUser>("users").find({}).sort({ createdAt: 1 }).toArray();
      return NextResponse.json({ users: users.map(safeUser) });
    }
    if (request.method === "POST" && route === "staff") {
      if (!hasPermission(user, "manage_users")) return NextResponse.json({ error: "User management access required" }, { status: 403 });
      const body = await request.json() as Record<string, any>; const email = cleanEmail(body.email); const permissions = (Array.isArray(body.permissions) ? body.permissions : []).filter((value: string) => allPermissions.includes(value) && value !== "manage_users");
      if (!email || !body.name) return NextResponse.json({ error: "Name and email are required" }, { status: 400 });
      const record = { name: String(body.name).trim(), email, role: body.role === "admin" ? "admin" : "staff", permissions, status: "invited", createdAt: new Date(), updatedAt: new Date(), invitedBy: user._id };
      const inserted = await db.collection("users").insertOne(record); const token = await createAccessToken(db, inserted.insertedId, "invite", 72); const appUrl = publicAppUrl(request);
      let emailSent = true; let emailError = "";
      try { await sendMail(request, { to: email, subject: "You are invited to Ayan Holidays CRM", html: `<p>Hello ${escapeHtml(record.name)},</p><p>You have been invited as ${escapeHtml(record.role)}. Set your password within 72 hours:</p><p><a href="${appUrl}/?invite=${token}">Accept invitation</a></p>` }); } catch (error) { emailSent = false; emailError = error instanceof Error ? error.message : "Email delivery failed"; }
      return NextResponse.json({ user: safeUser({ ...record, _id: inserted.insertedId } as CrmUser), emailSent, emailError }, { status: 201 });
    }
    const staffMatch = route.match(/^staff\/([a-f0-9]{24})$/);
    if (request.method === "PATCH" && staffMatch) {
      if (!hasPermission(user, "manage_users")) return NextResponse.json({ error: "User management access required" }, { status: 403 });
      const body = await request.json() as Record<string, any>; const targetId = new ObjectId(staffMatch[1]); const target = await db.collection<CrmUser>("users").findOne({ _id: targetId });
      if (!target || target.role === "super_admin") return NextResponse.json({ error: "The super admin account cannot be changed here" }, { status: 400 });
      const permissions = (Array.isArray(body.permissions) ? body.permissions : []).filter((value: string) => allPermissions.includes(value) && value !== "manage_users");
      await db.collection("users").updateOne({ _id: targetId }, { $set: { role: body.role === "admin" ? "admin" : "staff", permissions, updatedAt: new Date() } });
      const updated = await db.collection<CrmUser>("users").findOne({ _id: targetId });
      return NextResponse.json({ user: safeUser(updated!) });
    }
    if (request.method === "POST" && route === "notifications/email") {
      if (!hasPermission(user, "messages")) return NextResponse.json({ error: "Messaging access required" }, { status: 403 });
      const body = await request.json() as Record<string, any>;
      if (!body.to || !body.subject || !body.message) return NextResponse.json({ error: "Recipient, subject and message are required" }, { status: 400 });
      const sent = await sendMail(request, { to: cleanEmail(body.to), subject: String(body.subject), html: `<div style="font-family:Arial,sans-serif;line-height:1.6"><p>${escapeHtml(body.message).replace(/\n/g, "<br>")}</p><hr><small>Ayan Holidays Pvt. Ltd.</small></div>` });
      return NextResponse.json({ ok: true, id: sent?.id });
    }
    const result = await travelAction(db, request, route, user, permission => hasPermission(user, permission));
    if (result) return result;
    const recordMatch = route.match(/^(leads|flights)$/);
    if (request.method === "POST" && recordMatch) {
      if (!hasPermission(user, collectionPermission[recordMatch[1]])) return NextResponse.json({ error: "You do not have access to this section" }, { status: 403 });
      const body = await request.json() as Record<string, any>; const record = { ...body, ...(recordMatch[1] === "leads" ? { owner: user.name, stage: "New", history: body.note ? [String(body.note)] : [] } : {}), id: body.id || Date.now(), createdAt: new Date(), updatedAt: new Date(), createdBy: user._id };
      await db.collection(recordMatch[1]).insertOne(record); const { createdBy, ...saved } = record;
      return NextResponse.json(saved, { status: 201 });
    }
    if (request.method === "POST" && route === "packages") {
      if (!hasPermission(user, "packages")) return NextResponse.json({ error: "Package access required" }, { status: 403 });
      const body = await request.json() as Record<string, any>; let image = body.image || "";
      if (body.imageData) { const uploaded = await getCloudinary().uploader.upload(body.imageData, { folder: "ayan-holidays/packages", resource_type: "image", public_id: `${Date.now()}-${randomUUID().slice(0, 8)}` }); image = uploaded.secure_url; }
      const record = { id: body.id || Date.now(), title: body.title, location: body.location, days: body.days, price: body.price, tag: body.tag || "New", description: body.description || "", image, createdAt: new Date(), createdBy: user._id };
      await db.collection("packages").insertOne(record); const { createdBy, ...saved } = record;
      return NextResponse.json(saved, { status: 201 });
    }
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  } catch (error) { return errorResponse(error); }
}

type Context = { params: Promise<{ path: string[] }> };
export async function GET(request: NextRequest, context: Context) { return handler(request, (await context.params).path); }
export async function POST(request: NextRequest, context: Context) { return handler(request, (await context.params).path); }
export async function PATCH(request: NextRequest, context: Context) { return handler(request, (await context.params).path); }
