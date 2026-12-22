import { z } from "zod";
import type { Db, ObjectId, Document } from "mongodb";
import { NextResponse } from "next/server";
import {
  services,
  stages,
  toPaisa,
  npr,
  paymentStatus,
  tripDates,
  tripStatus,
  nepalToday,
} from "@/lib/travel";

const id = z.number().int().positive().safe();
const required = z.string().trim().min(1).max(160);
const note = z.string().trim().max(2000).default("");
const money = z
  .string()
  .regex(/^\d{1,10}(\.\d{1,2})?$/, "Use a positive amount with at most two decimal places.")
  .transform(toPaisa);
const booking = z.object({
  name: required,
  phone: required.regex(/^(?=(?:\D*\d){5})[+\d ()-]{5,30}$/, "Enter a valid phone number."),
  email: z.string().trim().email().max(254).or(z.literal("")).default(""),
  service: z.enum(services),
  booking: required,
  people: z.number().int().min(1).max(1000),
  total: money,
  paid: money,
  note,
  leadId: id.optional(),
});
const group = z.object({
  title: required,
  destination: required,
  start: z.string().date(),
  end: z.string().date(),
  coordinator: z.string().trim().max(160).default(""),
  hotel: z.string().trim().max(160).default(""),
  bookingIds: z.array(id).max(1000).default([]),
  guests: z.array(required).max(1000).default([]),
  itinerary: z.array(z.string().trim().min(1).max(500)).max(365).default([]),
  unnamed: z.number().int().min(0).max(1000).default(0),
});
const payment = z.object({ amount: money, expectedPaid: z.number().int().nonnegative(), note });
const progress = z.object({
  stage: z.enum(stages),
  followUp: z.union([
    z.literal(""),
    z
      .string()
      .regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/)
      .refine(
        (s) =>
          z
            .string()
            .datetime()
            .safeParse(s + ":00Z").success,
      ),
  ]),
  note,
});
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });
const projection = { _id: 0, createdBy: 0 };
export async function travelAction(
  db: Db,
  request: Request,
  route: string,
  user: { name: string; _id: ObjectId },
  can: (permission: string) => boolean,
) {
  const update = route.match(/^(leads|customers|groups)\/(\d+)$/) ?? route.match(/^(groups)\/(\d+)\/plan$/);
  const section = update?.[1] ?? route;
  if (
    update
      ? request.method !== "PATCH"
      : request.method !== "POST" || !["customers", "groups"].includes(route)
  )
    return;
  if (!can(section)) return fail("You do not have access to this section.", 403);
  const data = await request.json();
  const now = new Date();
  const audit = nepalToday(now) + " · " + user.name + " · ";
  const meta = { createdBy: user._id, createdAt: now, updatedAt: now };
  const recordId = Number(update?.[2]);
  try {
    if (section === "leads") {
      const { stage, followUp, note } = progress.parse(data);
      const entry =
        audit +
        stage +
        (followUp ? " · Follow-up " + followUp.replace("T", " ") : " · No follow-up") +
        (note ? " · " + note : "");
      const updated = await db
        .collection<{ history: string[]; stage: string; id: number }>("leads")
        .findOneAndUpdate(
          { id: recordId, stage: { $ne: "Won" } },
          [
            {
              $set: {
                stage,
                followUp: followUp || "Not scheduled",
                updatedAt: now,
                ...(note ? { note: { $literal: note } } : {}),
                // Older leads have a single note and no activity array.
                history: {
                  $concatArrays: [
                    { $ifNull: ["$history", { $cond: ["$note", ["$note"], []] }] },
                    { $literal: [entry] },
                  ],
                },
              },
            },
          ],
          { returnDocument: "after", projection },
        );
      return updated
        ? NextResponse.json(updated)
        : fail("Lead is missing or already converted. Refresh to check.", 409);
    }
    if (section === "customers" && update) {
      const { amount, expectedPaid, note } = payment.parse(data);
      const current = await db.collection("customers").findOne({ id: recordId });
      if (!current || !Number.isSafeInteger(current.totalPaisa))
        return fail("Booking amount unavailable.", 404);
      if (!amount || amount + expectedPaid > current.totalPaisa)
        return fail("Enter a payment within the outstanding balance.");
      const paidPaisa = expectedPaid + amount;
      const updated = await db
        .collection<{ history: string[]; paidPaisa: number; totalPaisa: number; id: number }>("customers")
        .findOneAndUpdate(
          { id: recordId, paidPaisa: expectedPaid, totalPaisa: current.totalPaisa },
          {
            $set: { paidPaisa, status: paymentStatus(current.totalPaisa, paidPaisa), updatedAt: now },
            $push: { history: audit + "Payment received " + npr(amount) + (note ? " · " + note : "") },
          },
          { returnDocument: "after", projection },
        );
      return updated
        ? NextResponse.json(updated)
        : fail("Payment has changed. Refresh before recording another payment.", 409);
    }
    if (section === "customers") {
      const { total, paid, note, leadId, ...fields } = booking.parse(data);
      if (total < 1 || paid > total)
        return fail("Enter a positive total and a deposit no greater than the total.");
      if (leadId && !can("leads")) return fail("Lead access required.", 403);
      const item = {
        ...fields,
        id: Date.now(),
        totalPaisa: total,
        paidPaisa: paid,
        status: paymentStatus(total, paid),
        history: [audit + "Booking confirmed · " + npr(paid) + " received" + (note ? " · " + note : "")],
        ...(leadId ? { leadId } : {}),
      };
      const customers = db.collection("customers");
      if (leadId) {
        // Claim the lead and save the booking together, including when two staff convert it simultaneously.
        const converted = await db.client.withSession((session) =>
          session.withTransaction(async () => {
            const result = await db
              .collection<{ history: string[]; stage: string; id: number }>("leads")
              .updateOne(
                { id: leadId, stage: { $ne: "Won" } },
                {
                  $set: { stage: "Won", followUp: "Not scheduled", bookingId: item.id, updatedAt: now },
                  $push: { history: audit + "Booking confirmed · " + item.booking },
                },
                { session },
              );
            if (!result.matchedCount) return false;
            await customers.insertOne({ ...item, ...meta }, { session });
            return true;
          }),
        );
        if (!converted) return fail("Lead is missing or already booked. Refresh to check.", 409);
      } else await customers.insertOne({ ...item, ...meta });
      return NextResponse.json(item, { status: 201 });
    }
    if (update && !route.endsWith("/plan")) {
      const { entry } = z.object({ entry: z.string().trim().min(1).max(1000) }).parse(data);
      const updated = await db
        .collection<{ updates: string[]; id: number }>("groups")
        .findOneAndUpdate(
          { id: recordId },
          { $push: { updates: audit + entry }, $set: { updatedAt: now } },
          { returnDocument: "after", projection },
        );
      return updated ? NextResponse.json(updated) : fail("Group not found.", 404);
    }
    const fields = group.parse(data);
    if (fields.end < fields.start) return fail("Return date cannot be before departure.");
    const ids = fields.bookingIds;
    if (ids.length && !can("customers")) return fail("Customer access required.", 403);
    const matches: Document[] = ids.length
      ? await db
          .collection("customers")
          .find({ id: { $in: ids } }, { projection: { name: 1, people: 1 } })
          .toArray()
      : [];
    if (matches.length !== ids.length) return fail("Check for missing or duplicate bookings.");
    const people = matches.reduce((n, c) => n + (c.people || 1), 0) + fields.guests.length + fields.unnamed;
    if (!Number.isInteger(people) || people < 1 || people > 1000)
      return fail("Include between 1 and 1,000 travellers.");
    const travellers = [
      ...matches.map((c) => c.name + (c.people > 1 ? " + " + (c.people - 1) : "")),
      ...fields.guests,
    ];
    const plan = { ...fields, people, travellers, dates: tripDates(fields.start, fields.end) };
    const status = tripStatus(fields.start, fields.end);
    if (update) {
      const { revision } = z.object({ revision: z.number().int().min(0) }).parse(data);
      const saved = await db
        .collection<{ id: number; revision?: number; bookingIds: number[] }>("groups")
        .findOneAndUpdate(
          {
            id: recordId,
            revision: revision || { $exists: false },
            ...(!can("customers") ? { bookingIds: { $size: 0 } } : {}),
          },
          { $set: { ...plan, updatedAt: now }, $inc: { revision: 1 } },
          { returnDocument: "after", projection },
        );
      return saved
        ? NextResponse.json({ ...saved, status })
        : fail("Group has changed or access is restricted. Refresh and try again.", 409);
    }
    const item = { ...plan, id: Date.now(), updates: [] };
    await db.collection("groups").insertOne({ ...item, ...meta });
    return NextResponse.json({ ...item, status }, { status: 201 });
  } catch (e) {
    if (e instanceof z.ZodError) return fail(e.issues[0].path.join(" ") + " — " + e.issues[0].message);
    throw e;
  }
}
