"use client";
import { useState, type FormEvent, type ReactNode } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { UsersRound, WalletCards, Check } from "lucide-react";
import { npr, services, stages, toPaisa, tripStatus } from "@/lib/travel";

export type Lead = {
  id: number;
  name: string;
  phone: string;
  interest: string;
  source: string;
  stage: string;
  followUp: string;
  owner: string;
  note: string;
  history?: string[];
  bookingId?: number;
};
export type Customer = {
  id: number;
  name: string;
  phone: string;
  email: string;
  booking: string;
  service: string;
  status: string;
  total?: string;
  paid?: string;
  passport?: string;
  totalPaisa?: number;
  paidPaisa?: number;
  people?: number;
  leadId?: number;
  history: string[];
};
export type Group = {
  id: number;
  title: string;
  flag?: string;
  people: number;
  dates: string;
  status: string;
  destination: string;
  coordinator: string;
  hotel: string;
  travellers: string[];
  itinerary: string[];
  start?: string;
  end?: string;
  bookingIds?: number[];
  unnamed?: number;
  updates?: string[];
  guests?: string[];
  revision?: number;
};
export type TourPackage = {
  id: number;
  title: string;
  location: string;
  days: string;
  price: string;
  tag: string;
  image: string;
  description: string;
};
const LOCAL_API = "/api";
export async function apiRequest<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(`${LOCAL_API}${path}`, {
    ...options,
    credentials: "include",
    headers: { "content-type": "application/json", ...(options?.headers || {}) },
  });
  const body = (await response.json()) as T & { error?: string };
  if (!response.ok) throw new Error(body.error || "Could not save. Please try again.");
  return body as T;
}
export function withStatus(group: Group) {
  return group.start && group.end ? { ...group, status: tripStatus(group.start, group.end) } : group;
}
export function due(item: Customer) {
  return (item.totalPaisa ?? 0) - (item.paidPaisa ?? 0);
}
type Fields = Record<string, string>;
function SaveForm({
  children,
  label,
  save,
  close,
}: {
  children: ReactNode;
  label: string;
  save: (form: Fields) => Promise<void>;
  close?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget;
    setBusy(true);
    setError("");
    try {
      await save(Object.fromEntries(new FormData(form)) as Fields);
      if (form.isConnected)
        for (const control of form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
          '[name="note"], [name="amount"], [name="entry"]',
        ))
          control.value = "";
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="lead-form travel-form" onSubmit={submit}>
      <div className="travel-fields">{children}</div>
      <div className="travel-bottom">
        {error && (
          <div className="travel-error" role="alert">
            {error}
          </div>
        )}
        <div>
          {close && (
            <button type="button" className="secondary" disabled={busy} onClick={close}>
              Cancel
            </button>
          )}
          <button className="primary" disabled={busy} type="submit">
            {busy ? "Saving…" : label}
          </button>
        </div>
      </div>
    </form>
  );
}
function Modal({
  title,
  description,
  children,
  close,
}: {
  title: string;
  description: string;
  children: ReactNode;
  close: () => void;
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className="lead-dialog travel-modal" onInteractOutside={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}
export function BookingForm({
  lead,
  packages,
  close,
  saved,
}: {
  lead?: Lead;
  packages: TourPackage[];
  close: () => void;
  saved: (v: Customer) => void;
}) {
  const [total, setTotal] = useState("");
  const [paid, setPaid] = useState("0");
  const [booking, setBooking] = useState(lead?.interest || "");
  const [service, setService] = useState(/flight|ticket/i.test(booking) ? "Flight" : "Tour package");
  const balance = toPaisa(total) - toPaisa(paid);
  return (
    <Modal
      title="Record booking"
      description={
        lead
          ? "Confirm this booking to mark the enquiry as won."
          : "Save the customer’s trip and any payment received."
      }
      close={close}
    >
      <SaveForm
        close={close}
        label="Confirm booking"
        save={async (fields) => {
          if (balance < 0) throw new Error("Amount received exceeds the booking total.");
          saved(
            await apiRequest<Customer>("/customers", {
              method: "POST",
              body: JSON.stringify({ ...fields, people: Number(fields.people), leadId: lead?.id }),
            }),
          );
        }}
      >
        <div className="form-row">
          <label>
            Customer name
            <input required name="name" defaultValue={lead?.name} maxLength={160} autoComplete="name" />
          </label>
          <label>
            Phone
            <input
              required
              type="tel"
              name="phone"
              defaultValue={lead?.phone}
              autoComplete="tel"
              placeholder="+977"
            />
          </label>
        </div>
        <div className="form-row">
          <label>
            Email (optional)
            <input type="email" name="email" autoComplete="email" />
          </label>
          <label>
            Travellers
            <input name="people" type="number" min="1" max="1000" defaultValue={1} required />
          </label>
        </div>
        <div className="form-row">
          <label>
            Service
            <select name="service" value={service} onChange={(e) => setService(e.target.value)}>
              {services.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
          <label>
            Booking details
            <input
              required
              name="booking"
              list="catalogue"
              maxLength={160}
              placeholder="Trip or reference"
              value={booking}
              onChange={(e) => setBooking(e.target.value)}
            />
          </label>
        </div>
        {service === "Tour package" && (
          <datalist id="catalogue">
            {packages.map((p) => (
              <option key={p.id} value={p.title}>
                {p.price}
              </option>
            ))}
          </datalist>
        )}
        <div className="form-row">
          <label>
            Booking total (NPR)
            <input
              required
              type="number"
              name="total"
              inputMode="decimal"
              min="0.01"
              step="0.01"
              placeholder="0.00"
              value={total}
              onChange={(e) => setTotal(e.target.value)}
            />
          </label>
          <label>
            Amount received (NPR)
            <input
              required
              type="number"
              name="paid"
              inputMode="decimal"
              min="0"
              step="0.01"
              value={paid}
              onChange={(e) => setPaid(e.target.value)}
            />
          </label>
        </div>
        <div className="travel-summary" aria-live="polite">
          <WalletCards size={18} /> Balance due<strong>{balance < 0 ? "Check payment" : npr(balance)}</strong>
        </div>
        <label>
          Booking notes (optional)
          <textarea
            name="note"
            maxLength={2000}
            placeholder="Payment reference, preferences or special requests"
          />
        </label>
      </SaveForm>
    </Modal>
  );
}
function lines(text: string) {
  return text
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean);
}
export function GroupForm({
  customers,
  initial,
  group,
  owner,
  close,
  saved,
}: {
  customers: Customer[];
  initial?: Customer;
  group?: Group;
  owner: string;
  close: () => void;
  saved: (v: Group) => void;
}) {
  const [selected, setSelected] = useState<number[]>(group?.bookingIds ?? (initial ? [initial.id] : []));
  const [start, setStart] = useState(group?.start || "");
  const [search, setSearch] = useState("");
  const [guests, setGuests] = useState(group?.guests?.join("\n") || "");
  const [unnamed, setUnnamed] = useState(String(group?.unnamed || 0));
  const people =
    customers.reduce((n, c) => (selected.includes(c.id) ? n + (c.people || 1) : n), 0) +
    lines(guests).length +
    Number(unnamed);
  const visible = customers.filter((c) =>
    [c.name, c.phone, c.booking].join(" ").toLowerCase().includes(search.trim().toLowerCase()),
  );
  return (
    <Modal
      title={group ? "Edit group" : "Create group"}
      description="Manage the departure and traveller list."
      close={close}
    >
      <SaveForm
        close={close}
        label={group ? "Save group" : "Create group"}
        save={async (fields) => {
          if (!people) throw new Error("Select a booking, enter names or add a traveller count.");
          saved(
            await apiRequest<Group>(group ? "/groups/" + group.id + "/plan" : "/groups", {
              method: group ? "PATCH" : "POST",
              body: JSON.stringify({
                ...fields,
                revision: group?.revision ?? 0,
                unnamed: Number(unnamed),
                guests: lines(guests),
                bookingIds: selected,
                itinerary: lines(fields.itinerary),
              }),
            }),
          );
        }}
      >
        <div className="form-row">
          <label>
            Group name
            <input
              name="title"
              required
              maxLength={160}
              defaultValue={group?.title ?? initial?.booking}
              placeholder="Delhi winter tour"
            />
          </label>
          <label>
            Destination
            <input
              name="destination"
              defaultValue={group?.destination}
              required
              maxLength={160}
              placeholder="Delhi, India"
            />
          </label>
        </div>
        <div className="form-row">
          <label>
            Departure
            <input
              name="start"
              defaultValue={group?.start}
              required
              type="date"
              onChange={(e) => setStart(e.target.value)}
            />
          </label>
          <label>
            Return
            <input name="end" defaultValue={group?.end} required type="date" min={start} />
          </label>
        </div>
        <div className="form-row">
          <label>
            Coordinator
            <input name="coordinator" maxLength={160} defaultValue={group?.coordinator ?? owner} />
          </label>
          <label>
            Hotel (optional)
            <input name="hotel" defaultValue={group?.hotel} maxLength={160} />
          </label>
        </div>
        {customers.length > 0 && (
          <div className="booking-picker">
            <label>
              Link bookings ({selected.length} selected)
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by name, phone or trip"
              />
            </label>
            <div>
              {visible.map((c) => (
                <label key={c.id}>
                  <input
                    type="checkbox"
                    checked={selected.includes(c.id)}
                    onChange={(e) =>
                      setSelected(
                        e.target.checked ? [...selected, c.id] : selected.filter((id) => id !== c.id),
                      )
                    }
                  />
                  <span>
                    {c.name}
                    <small>{c.booking}</small>
                  </span>
                  <span>× {c.people || 1}</span>
                </label>
              ))}
              {!visible.length && <small>No matching bookings</small>}
            </div>
          </div>
        )}
        <div className="form-row">
          <label>
            Additional names
            <textarea
              value={guests}
              onChange={(e) => setGuests(e.target.value)}
              placeholder="One traveller per line"
            />
          </label>
          <label>
            Additional unnamed travellers
            <input
              type="number"
              min="0"
              max="1000"
              required
              value={unnamed}
              onChange={(e) => setUnnamed(e.target.value)}
            />
          </label>
        </div>
        <div className="travel-summary" aria-live="polite">
          <UsersRound size={18} />
          Total travellers<strong>{people}</strong>
        </div>
        <label>
          Itinerary (optional)
          <textarea
            name="itinerary"
            defaultValue={group?.itinerary.join("\n")}
            placeholder="One day or stop per line"
          />
        </label>
      </SaveForm>
    </Modal>
  );
}
export function LeadProgress({
  lead,
  save,
  book,
}: {
  lead: Lead;
  save: (l: Lead) => void;
  book?: () => void;
}) {
  const steps = [...stages, "Won"];
  return (
    <div className="travel-tools lead-editor">
      <ol className="lead-progress">
        {steps.map((stage, i) => (
          <li key={stage} className={i <= steps.indexOf(lead.stage) ? "reached" : ""}>
            <span>{i < steps.indexOf(lead.stage) ? <Check size={13} /> : i + 1}</span>
            {stage}
          </li>
        ))}
      </ol>
      {lead.stage !== "Won" && (
        <SaveForm
          label="Save progress"
          save={async (data) =>
            save(await apiRequest<Lead>("/leads/" + lead.id, { method: "PATCH", body: JSON.stringify(data) }))
          }
        >
          <label>
            Lead status
            <select name="stage" defaultValue={lead.stage}>
              {stages.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
          <label>
            Next follow-up
            <input
              type="datetime-local"
              name="followUp"
              defaultValue={lead.followUp?.includes("T") ? lead.followUp : ""}
            />
          </label>
          <label>
            Add note
            <textarea name="note" maxLength={2000} placeholder="What did you agree with the customer?" />
          </label>
        </SaveForm>
      )}
      {book && (
        <button className="secondary wide" onClick={book}>
          {lead.stage === "Won" ? "View booking" : "Record booking"}
        </button>
      )}
    </div>
  );
}
export function PaymentForm({ item, save }: { item: Customer; save: (c: Customer) => void }) {
  return (
    <div className="travel-tools">
      <div className="travel-summary">
        <WalletCards size={18} />
        Balance due<strong>{npr(due(item))}</strong>
      </div>
      {due(item) > 0 && (
        <SaveForm
          label="Record payment"
          save={async (data) =>
            save(
              await apiRequest<Customer>("/customers/" + item.id, {
                method: "PATCH",
                body: JSON.stringify({ ...data, expectedPaid: item.paidPaisa }),
              }),
            )
          }
        >
          <div className="form-row">
            <label>
              Payment (NPR)
              <input
                name="amount"
                type="number"
                min="0.01"
                step="0.01"
                max={due(item) / 100}
                inputMode="decimal"
                required
              />
            </label>
            <label>
              Reference (optional)
              <input name="note" maxLength={2000} />
            </label>
          </div>
        </SaveForm>
      )}
    </div>
  );
}
export function GroupUpdate({ group, save }: { group: Group; save: (g: Group) => void }) {
  return (
    <div className="travel-tools">
      <SaveForm
        label="Save update"
        save={async (data) =>
          save(
            withStatus(
              await apiRequest<Group>("/groups/" + group.id, { method: "PATCH", body: JSON.stringify(data) }),
            ),
          )
        }
      >
        <label>
          Trip update
          <textarea
            name="entry"
            required
            maxLength={1000}
            placeholder="Places visited or changes to the plan"
          />
        </label>
      </SaveForm>
    </div>
  );
}
