export const stages = ["New", "Contacted", "Proposal", "Negotiation"] as const;
export const services = ["Tour package", "Flight", "Hotel", "Visa", "Transport", "Other"] as const;
export function npr(paisa: number) {
  return "NPR " + (paisa / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 });
}
export function toPaisa(value: string) {
  const [whole, decimal = ""] = value.split(".");
  return Number(whole) * 100 + Number(decimal.padEnd(2, "0"));
}
export function nepalToday(now = new Date()) {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kathmandu" }).format(now);
}
export function tripStatus(start: string, end: string, today = nepalToday()) {
  return today < start ? "Upcoming" : today > end ? "Completed" : "Ongoing";
}
export function tripDates(start: string, end: string) {
  const format = (date: string) =>
    new Date(date + "T00:00:00Z").toLocaleDateString("en-GB", {
      timeZone: "UTC",
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  return start === end ? format(start) : format(start) + " – " + format(end);
}
export function paymentStatus(total: number, paid: number) {
  return total === paid ? "Paid" : paid ? "Part paid" : "Unpaid";
}
