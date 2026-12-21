import { createInterface } from "node:readline";
import bcrypt from "bcryptjs";
import { MongoClient } from "mongodb";

if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI is required");
const reader = createInterface({ input: process.stdin, crlfDelay: Infinity });
let input = "";
for await (const line of reader) input += line;
const { email, password, name = "Prajwol Gautam" } = JSON.parse(input || "{}");
if (!email || !password || String(password).length < 10) throw new Error("A valid email and password of at least 10 characters are required");

const client = new MongoClient(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 8000 });
await client.connect();
const db = client.db(process.env.MONGODB_DB || "ayan_holidays_crm");
const dataCollections = ["leads", "flights", "customers", "groups", "packages", "sessions", "password_tokens"];
const deleted = {};
for (const collection of dataCollections) deleted[collection] = (await db.collection(collection).deleteMany({})).deletedCount;
await db.collection("users").deleteMany({});
const passwordHash = await bcrypt.hash(String(password), 12);
await db.collection("users").insertOne({
  name,
  email: String(email).trim().toLowerCase(),
  passwordHash,
  role: "super_admin",
  permissions: ["leads", "packages", "customers", "groups", "flights", "messages", "manage_users"],
  status: "active",
  createdAt: new Date(),
  updatedAt: new Date(),
});
await client.close();
process.stdout.write(JSON.stringify({ ok: true, deleted, users: 1 }));
