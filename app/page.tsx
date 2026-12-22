"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import {BookingForm, GroupForm, PaymentForm, LeadProgress, GroupUpdate, apiRequest, due, withStatus, type Lead, type Group, type Customer, type TourPackage} from "./travel-forms";
import {npr, stages} from "@/lib/travel";
import "./travel.css";
import {
  Bell, CalendarDays, ChevronRight, CircleDollarSign, Cloud, FileText, Globe2,
  LayoutDashboard, LockKeyhole, LogOut, Mail, MapPin, MapPinned, Menu, MessageSquareText, MoreHorizontal,
  PackageOpen, Phone, Plane, Plus, Search, Send, Settings, Sparkles, Ticket,
  TrendingUp, UserPlus, UserRound, UsersRound, WalletCards, X,
} from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";

type Section = "Dashboard" | "Leads" | "Packages" | "Customers" | "Tour Groups" | "Flights" | "Messages" | "Team" | "Integrations";
type Permission = "leads" | "packages" | "customers" | "groups" | "flights" | "messages" | "manage_users";
type AppUser = { id: string; name: string; email: string; role: "super_admin" | "admin" | "staff"; permissions: Permission[]; status: string };
type FlightRecord = { id: number; passenger: string; route: string; date: string; time: string; airline: string; flightNo: string; pnr: string; status: string };
type Detail = { kind: "lead"; item: Lead } | { kind: "customer"; item: Customer } | { kind: "group"; item: Group } | { kind: "flight"; item: FlightRecord } | null;

const initialLeads: Lead[] = [];
const initialCustomers: Customer[] = [];
const initialGroups: Group[] = [];
const initialFlights: FlightRecord[] = [];
const initialPackages: TourPackage[] = [];

function fileDataUrl(file: File) { return new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsDataURL(file); }); }

const nav: { label: Section; icon: typeof LayoutDashboard }[] = [
  { label: "Dashboard", icon: LayoutDashboard }, { label: "Leads", icon: TrendingUp }, { label: "Packages", icon: PackageOpen },
  { label: "Customers", icon: UserRound }, { label: "Tour Groups", icon: UsersRound }, { label: "Flights", icon: Plane },
  { label: "Messages", icon: MessageSquareText }, { label: "Team", icon: UserPlus }, { label: "Integrations", icon: Cloud },
];
const sectionPermission: Partial<Record<Section, Permission>> = { Leads:"leads", Packages:"packages", Customers:"customers", "Tour Groups":"groups", Flights:"flights", Messages:"messages", Team:"manage_users" };
const permissionOptions: { value: Permission; label: string; text: string }[] = [
  {value:"leads",label:"Leads",text:"View and manage enquiries"},{value:"customers",label:"Customers",text:"View booking and customer records"},{value:"packages",label:"Packages",text:"Create and view packages"},{value:"groups",label:"Tour Groups",text:"Manage travellers and itineraries"},{value:"flights",label:"Flights",text:"Manage ticketing records"},{value:"messages",label:"Messages",text:"Send client email notifications"},
];
const stageClass: Record<string, string> = { Negotiation:"amber", Paid:"green", "Part paid":"amber", Unpaid:"amber", New: "blue", Contacted: "amber", Proposal: "purple", Won: "green", Confirmed: "green", Issued: "green", "Deposit paid": "blue", Ticketed: "green", "On hold": "amber", Quotation: "purple" };

export default function Home() {
  const [user, setUser] = useState<AppUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [section, setSection] = useState<Section>("Dashboard");
  const [mobileNav, setMobileNav] = useState(false);
  const [leadOpen, setLeadOpen] = useState(false);
  const [flightOpen, setFlightOpen] = useState(false);
  const [packageOpen, setPackageOpen] = useState(false);
  const [detail, setDetail] = useState<Detail>(null);
  const [editor,setEditor] = useState<{kind:"booking";lead?:Lead}|{kind:"group";customer?:Customer;group?:Group}|null>(null);
  const [onlyDue,setOnlyDue] = useState(false);
  const [leads, setLeads] = useState(initialLeads);
  const [flights, setFlights] = useState(initialFlights);
  const [customerItems, setCustomerItems] = useState(initialCustomers);
  const [groupItems, setGroupItems] = useState(initialGroups);
  const [packageItems, setPackageItems] = useState(initialPackages);
  const [services, setServices] = useState({ mongodb: "checking", cloudinary: "checking", resend: "checking" });
  const [query, setQuery] = useState("");
  const [toast, setToast] = useState("");
  const filtered = useMemo(() => leads.filter(l => `${l.name} ${l.interest} ${l.source} ${l.phone}`.toLowerCase().includes(query.toLowerCase())), [leads, query]);
  const matches = (...values:string[])=>values.join(" ").toLowerCase().includes(query.trim().toLowerCase());
  const groups = groupItems.map(withStatus);
  const linked = detail?.kind==="lead" ? customerItems.find(c=>c.id===detail.item.bookingId) : undefined;
  const notify = (message: string) => { setToast(message); window.setTimeout(() => setToast(""), 2600); };

  useEffect(() => {
    void apiRequest<{user:AppUser}>("/auth/me").then(data => setUser(data.user)).catch(() => setUser(null)).finally(() => setAuthReady(true));
    void apiRequest<{mongodb:string;cloudinary:string;resend:string}>("/health").then(setServices).catch(() => setServices({mongodb:"offline",cloudinary:"offline",resend:"offline"}));
  }, []);

  useEffect(() => {
    if (!user) return;
    let cancelled=false;
    void apiRequest<{ leads: Lead[]; flights: FlightRecord[]; customers: Customer[]; groups: Group[]; packages: TourPackage[] }>("/bootstrap")
      .then(data => { if(cancelled)return; setLeads(data.leads); setFlights(data.flights); setCustomerItems(data.customers); setGroupItems(data.groups); setPackageItems(data.packages); })
      .catch(() => {if(!cancelled) notify("Could not load CRM records")});
    return ()=>{cancelled=true};
  }, [user]);

  async function createLead(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const d = new FormData(event.currentTarget);
    const lead: Lead = { id: Date.now(), name: String(d.get("name")), phone: String(d.get("phone")), interest: String(d.get("interest")), source: String(d.get("source")), stage: "New", followUp: String(d.get("followUp") || "Not scheduled"), owner: user?.name || "Staff", note: String(d.get("note") || "New enquiry") };
    try {
      const saved = await apiRequest<Lead>("/leads", { method: "POST", body: JSON.stringify(lead) });
      setLeads(v => [saved, ...v]);
      setLeadOpen(false);
      changeSection("Leads");
      setDetail({kind:"lead", item:saved});
      notify("Lead saved");
    }
    catch { notify("Could not save lead — check the local database connection"); }
  }
  async function createFlight(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const d = new FormData(event.currentTarget);
    const flight: FlightRecord = { id: Date.now(), passenger: String(d.get("passenger")), route: String(d.get("route")), date: String(d.get("date")), time: String(d.get("time")), airline: String(d.get("airline")), flightNo: String(d.get("flightNo")), pnr: String(d.get("pnr") || "Awaiting"), status: String(d.get("status")) };
    try { const saved = await apiRequest<FlightRecord>("/flights", { method: "POST", body: JSON.stringify(flight) }); setFlights(v => [saved, ...v]); setFlightOpen(false); setSection("Flights"); notify(`Flight saved for ${flight.passenger}`); }
    catch { notify("Could not save flight — check the local database connection"); }
  }
  async function createPackage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const d = new FormData(event.currentTarget); const file = d.get("photo");
    try {
      const payload = { id: Date.now(), title: String(d.get("title")), location: String(d.get("location")), days: String(d.get("days")), price: String(d.get("price")), tag: String(d.get("tag") || "New"), description: String(d.get("description")), imageData: file instanceof File && file.size ? await fileDataUrl(file) : undefined };
      const saved = await apiRequest<TourPackage>("/packages", { method: "POST", body: JSON.stringify(payload) }); setPackageItems(v => [saved, ...v]); setPackageOpen(false); setSection("Packages"); notify("Package and photo saved");
    } catch { notify("Package upload failed — check Cloudinary connection"); }
  }
  const changeSection = (next: Section) => { const required=sectionPermission[next]; if(required&&!user?.permissions.includes(required)){notify("You do not have access to that section");return} setSection(next); setQuery(""); setMobileNav(false); };
  const visibleNav = nav.filter(item => !sectionPermission[item.label] || user?.permissions.includes(sectionPermission[item.label]!));
  async function logout() { await apiRequest("/auth/logout", {method:"POST",body:"{}"}).catch(()=>null); setUser(null); setCustomerItems([]);setLeads([]);setPackageItems([]);setFlights([]);setGroupItems([]);setEditor(null);setDetail(null);setQuery("");setOnlyDue(false); setSection("Dashboard"); }

  if (!authReady) return <div className="auth-screen"><div className="auth-card loading-card"><img src="/ayan-logo.jpg" alt="Ayan Holidays"/><span>Securing your workspace…</span></div></div>;
  if (!user) return <AuthScreen onLogin={setUser}/>;

  return <div className="app-shell">
    <aside className={`sidebar ${mobileNav ? "open" : ""}`}>
      <div className="brand"><img className="brand-logo" src="/ayan-logo.jpg" alt="Ayan Holidays"/><button className="mobile-close" onClick={() => setMobileNav(false)} aria-label="Close menu"><X/></button></div>
      <nav aria-label="Main navigation">{visibleNav.map(({label, icon: Icon}) => <button key={label} className={section === label ? "active" : ""} onClick={() => changeSection(label)}><Icon size={19}/><span>{label}</span>{label === "Leads" && <b>{leads.length}</b>}</button>)}</nav>
      <div className="sidebar-foot"><button onClick={() => changeSection("Integrations")}><Settings size={19}/>Settings</button><div className="staff"><div className="avatar">{initials(user.name)}</div><div><strong>{user.name}</strong><span>{user.role === "super_admin" ? "Super Admin" : user.role}</span></div><button className="logout-mini" onClick={logout} aria-label="Sign out"><LogOut size={18}/></button></div></div>
    </aside>
    {mobileNav && <button className="nav-scrim" onClick={() => setMobileNav(false)} aria-label="Close navigation"/>}
    <main className="main">
      <header className="topbar"><button className="menu-button" onClick={() => setMobileNav(true)} aria-label="Open menu"><Menu/></button><div className="search"><Search size={18}/><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search leads, tours or customers…"/></div><div className="top-actions"><button aria-label="Notifications" className="icon-button"><Bell size={19}/></button>{user.permissions.includes("leads")&&<button className="primary add-lead-top" onClick={() => setLeadOpen(true)}><Plus size={18}/>Add new lead</button>}</div></header>
      <div className="content">
        {section === "Dashboard" && <Dashboard name={user.name} permissions={user.permissions} leads={leads} flights={flights} groups={groups.filter(g=>g.status==="Ongoing")} setSection={changeSection} setLeadOpen={setLeadOpen} onGroup={item => setDetail({kind:"group", item})}/>}
        {section === "Leads" && <Leads leads={filtered} setLeadOpen={setLeadOpen} onSelect={item => setDetail({kind:"lead", item})}/>}
        {section === "Packages" && <Packages packages={packageItems} onAdd={() => setPackageOpen(true)}/>}
        {section==="Customers"&&<Customers customers={customerItems.filter(c=>matches(c.name,c.phone,c.booking,c.service,c.email))} onlyDue={onlyDue} toggle={setOnlyDue} onAdd={()=>setEditor({kind:"booking"})} onSelect={item=>setDetail({kind:"customer",item})}/>}
        {section==="Tour Groups"&&<Groups groups={groups.filter(g=>matches(g.title,g.destination,g.coordinator,...(g.travellers||[])))} onAdd={()=>setEditor({kind:"group"})} onSelect={item=>setDetail({kind:"group",item})}/>}
        {section === "Flights" && <Flights flights={flights} onAdd={() => setFlightOpen(true)} onSelect={item => setDetail({kind:"flight", item})}/>}
        {section === "Messages" && <Messages notify={notify}/>}
        {section === "Team" && <Team currentUser={user} notify={notify}/>}
        {section === "Integrations" && <Integrations services={services}/>}
      </div>
    </main>
    <MobileBar section={section} permissions={user.permissions} changeSection={changeSection} openMenu={() => setMobileNav(true)}/>

    <Dialog open={leadOpen} onOpenChange={setLeadOpen}><DialogContent className="lead-dialog"><DialogHeader><DialogTitle>Add a new lead</DialogTitle><DialogDescription>Save the enquiry, note and next follow-up.</DialogDescription></DialogHeader><form onSubmit={createLead} className="lead-form"><label>Full name<input name="name" required placeholder="Customer name"/></label><div className="form-row"><label>Phone<input name="phone" required placeholder="98XXXXXXXX"/></label><label>Source<select name="source"><option>Facebook</option><option>Instagram</option><option>WhatsApp</option><option>Walk-in</option><option>Referral</option><option>Phone</option><option>Website</option></select></label></div><label>Interested in<input name="interest" required placeholder="India tour, flight ticketing, package…"/></label><label>Follow-up<input name="followUp" type="datetime-local"/></label><label>Notes<textarea name="note" placeholder="Traveller count, budget, preferences…"/></label><button className="primary wide" type="submit">Save lead</button></form></DialogContent></Dialog>
    <Dialog open={flightOpen} onOpenChange={setFlightOpen}><DialogContent className="lead-dialog"><DialogHeader><DialogTitle>Add upcoming flight</DialogTitle><DialogDescription>Track every customer ticket booked through Ayan Holidays.</DialogDescription></DialogHeader><form onSubmit={createFlight} className="lead-form"><label>Passenger / customer<input name="passenger" required placeholder="Traveller name"/></label><div className="form-row"><label>Route<input name="route" required placeholder="KTM → DEL"/></label><label>Date<input name="date" required placeholder="12 Oct 2026"/></label></div><div className="form-row"><label>Departure time<input name="time" required type="time"/></label><label>Airline<input name="airline" required placeholder="Air India"/></label></div><div className="form-row"><label>Flight no.<input name="flightNo" required placeholder="AI 216"/></label><label>PNR<input name="pnr" placeholder="ABC123"/></label></div><label>Status<select name="status"><option>Ticketed</option><option>On hold</option><option>Quotation</option></select></label><button className="primary wide" type="submit">Save flight</button></form></DialogContent></Dialog>
    <Dialog open={packageOpen} onOpenChange={setPackageOpen}><DialogContent className="lead-dialog"><DialogHeader><DialogTitle>Add tour package</DialogTitle><DialogDescription>The photo uploads to Cloudinary and package details save in MongoDB.</DialogDescription></DialogHeader><form onSubmit={createPackage} className="lead-form"><label>Package title<input name="title" required placeholder="Thailand Family Escape"/></label><label>Destination<input name="location" required placeholder="Bangkok · Pattaya"/></label><div className="form-row"><label>Duration<input name="days" required placeholder="6D / 5N"/></label><label>Price<input name="price" required placeholder="NPR 95,000"/></label></div><label>Label<input name="tag" placeholder="Family favourite"/></label><label>Description<textarea name="description" required placeholder="Hotels, transfers, sightseeing and inclusions…"/></label><label>Package photo<input name="photo" type="file" accept="image/png,image/jpeg,image/webp" required/></label><button className="primary wide" type="submit">Upload & save package</button></form></DialogContent></Dialog>
    {editor?.kind==="booking"&&<BookingForm packages={packageItems} lead={editor.lead} close={()=>setEditor(null)} saved={item=>{
      setCustomerItems(prev=>[item,...prev]);
      if(item.leadId)setLeads(prev=>prev.map(l=>l.id===item.leadId?{...l,stage:"Won",bookingId:item.id,followUp:"Not scheduled",history:[...(l.history||[]),"Booking confirmed · "+item.booking]}:l));
      setQuery("");setOnlyDue(false);setEditor(null);changeSection("Customers");setDetail({kind:"customer",item});notify("Booking confirmed");
    }}/>}
    {editor?.kind==="group"&&<GroupForm customers={customerItems} owner={user.name} initial={editor.customer} group={editor.group} close={()=>setEditor(null)} saved={item=>{
      setGroupItems(prev=>[item,...prev.filter(g=>g.id!==item.id)]);setQuery("");setEditor(null);changeSection("Tour Groups");setDetail({kind:"group",item});notify(editor.group?"Group updated":"Tour group created");
    }}/>}
    <DetailSheet detail={detail} onClose={()=>setDetail(null)}>
      {detail?.kind==="lead"&&<>
        <LeadProgress lead={detail.item} save={item=>{setLeads(prev=>prev.map(l=>l.id===item.id?item:l));setDetail({kind:"lead",item});notify("Progress saved")}}
         book={linked?()=>setDetail({kind:"customer",item:linked}):user.permissions.includes("customers")&&detail.item.stage!=="Won"?()=>{setDetail(null);setEditor({kind:"booking",lead:detail.item})}:undefined}/>
        <LeadDetail lead={detail.item}/>
      </>}
      {detail?.kind==="customer"&&<>
        <CustomerDetail customer={detail.item}/>
        {detail.item.totalPaisa!=null&&<PaymentForm item={detail.item} save={item=>{setCustomerItems(prev=>prev.map(c=>c.id===item.id?item:c));setDetail({kind:"customer",item});notify("Payment recorded")}}/>}
        {user.permissions.includes("groups")&&<div className="travel-tools">
          {groups.filter(g=>g.bookingIds?.includes(detail.item.id)).map(g=><button className="secondary" key={g.id} onClick={()=>setDetail({kind:"group",item:g})}>{g.title}<ChevronRight size={16}/></button>)}
          <button className="secondary" onClick={()=>{setDetail(null);setEditor({kind:"group",customer:detail.item})}}><Plus size={16}/>Create group</button>
        </div>}
        <DetailBlock title="Booking activity"><Timeline items={[...(detail.item.history||[])].reverse()}/></DetailBlock>
      </>}
      {detail?.kind==="group"&&<>
        {detail.item.start&&(!detail.item.bookingIds?.length||user.permissions.includes("customers"))&&<button className="secondary wide" style={{marginBottom:16}} onClick={()=>{setDetail(null);setEditor({kind:"group",group:detail.item})}}>Edit group & travellers</button>}
        <GroupDetail group={detail.item}/>
        <GroupUpdate group={detail.item} save={item=>{setGroupItems(prev=>prev.map(g=>g.id===item.id?item:g));setDetail({kind:"group",item});notify("Trip update saved")}}/>
        {Boolean(detail.item.updates?.length)&&<DetailBlock title="Trip log"><Timeline items={[...(detail.item.updates||[])].reverse()}/></DetailBlock>}
      </>}
      {detail?.kind==="flight"&&<FlightDetail flight={detail.item}/>}
    </DetailSheet>
    {toast && <div className="toast"><Sparkles size={17}/>{toast}</div>}
  </div>;
}

function Dashboard({name,permissions,leads,flights,groups,setSection,setLeadOpen,onGroup}:{name:string;permissions:Permission[];leads:Lead[];flights:FlightRecord[];groups:Group[];setSection:(s:Section)=>void;setLeadOpen:(v:boolean)=>void;onGroup:(g:Group)=>void}) {
  const today = new Intl.DateTimeFormat("en-NP",{weekday:"long",day:"numeric",month:"long"}).format(new Date());
  const scheduled=leads.filter(l=>l.stage!=="Won"&&l.followUp&&l.followUp!=="Not scheduled").sort((a,b)=>a.followUp.localeCompare(b.followUp));
  return <><div className="page-title"><div><p>{today}</p><h1>Welcome, {name.split(" ")[0]}.</h1><span>Your Ayan Holidays workspace is ready for real customer records.</span></div>{permissions.includes("groups")&&<button className="secondary" onClick={() => setSection("Tour Groups")}><MapPinned size={18}/>View active tours</button>}</div>
    <section className="stats"><Stat icon={TrendingUp} label="Open leads" value={String(leads.filter(l=>l.stage!=="Won").length)} note="Live records" tone="navy"/><Stat icon={CalendarDays} label="Follow-ups" value={String(scheduled.length)} note="Scheduled" tone="orange"/><Stat icon={Plane} label="Upcoming flights" value={String(flights.length)} note="Tracked bookings" tone="blue"/><Stat icon={UsersRound} label="Active groups" value={String(groups.length)} note="Ongoing tours" tone="green"/></section>
    <div className="dashboard-grid"><section className="panel followups"><PanelHead title="Lead follow-ups" action="View leads" onClick={()=>setSection("Leads")}/>{scheduled.slice(0,3).map(l=><div className="follow-row" key={l.id}><span className="time">{l.followUp?.replace("T"," ")}</span><div className="mini-avatar">{initials(l.name)}</div><div className="follow-main"><strong>{l.name}</strong><span>{l.interest}</span></div><span className={`source ${l.source.toLowerCase()}`}>{l.source}</span><a href={"tel:"+l.phone} aria-label={`Call ${l.name}`}><Phone size={17}/></a></div>)}{!scheduled.length&&<EmptyInline text="No follow-ups scheduled."/>}{permissions.includes("leads")&&<button className="quick-add" onClick={()=>setLeadOpen(true)}><Plus size={17}/>Add enquiry</button>}</section>
      <section className="panel trips"><PanelHead title="Ongoing trips" action="All groups" onClick={()=>setSection("Tour Groups")}/>{groups.map(g=><button className="trip trip-button" key={g.id} onClick={()=>onGroup(g)}><div className="flag">{g.flag||<MapPinned size={20}/>}</div><div className="trip-main"><div><strong>{g.title}</strong><span>{g.people} travellers · {g.status}</span></div><small>{g.destination}</small></div><ChevronRight size={17}/></button>)}{!groups.length&&<EmptyInline text="No ongoing tour groups."/>}</section></div>
    <section className="panel upcoming-strip"><PanelHead title="Next departures" action="All flights" onClick={()=>setSection("Flights")}/><div className="mini-flights">{flights.slice(0,3).map(f=><div key={f.id}><div className="route-icon"><Plane size={17}/></div><div><strong>{f.route}</strong><span>{f.passenger}</span></div><div><b>{f.date}</b><span>{f.time} · {f.flightNo}</span></div></div>)}</div>{!flights.length&&<EmptyInline text="No upcoming flights recorded."/>}</section>
  </>;
}

function Leads({leads,setLeadOpen,onSelect}:{leads:Lead[];setLeadOpen:(v:boolean)=>void;onSelect:(l:Lead)=>void}) { return <><SectionTitle eyebrow="SALES PIPELINE" title="Leads" text="Open a lead to update its status, schedule a follow-up or add a note." action="Add lead" onAction={()=>setLeadOpen(true)}/><div className="pipeline sales-stages">{[...stages,"Won"].map(s=><div key={s}><span>{s}</span><strong>{leads.filter(l=>l.stage===s).length}</strong></div>)}</div><section className="panel table-card desktop-table"><table><thead><tr><th>Lead</th><th>Interest</th><th>Source</th><th>Stage</th><th>Next follow-up</th><th>Owner</th></tr></thead><tbody>{leads.map(l=><tr key={l.id} onClick={()=>onSelect(l)} tabIndex={0}><td><button className="name-link" onClick={()=>onSelect(l)}>{l.name}</button><span>{l.phone}</span></td><td>{l.interest}</td><td>{l.source}</td><td><em className={`stage ${stageClass[l.stage]}`}>{l.stage}</em></td><td>{l.followUp?.replace("T"," ")}</td><td>{l.owner}</td></tr>)}</tbody></table></section><div className="mobile-records">{leads.map(l=><button className="record-card" key={l.id} onClick={()=>onSelect(l)}><div><div className="mini-avatar">{initials(l.name)}</div><span className={`stage ${stageClass[l.stage]}`}>{l.stage}</span></div><strong>{l.name}</strong><span>{l.interest}</span><small>{l.followUp.replace("T"," ")}</small><ChevronRight size={18}/></button>)}</div>{!leads.length&&<div className="empty panel">No matching leads found.</div>}</> }

function Customers({customers,onAdd,onSelect,onlyDue,toggle}:{customers:Customer[];onAdd:()=>void;onSelect:(c:Customer)=>void;onlyDue:boolean;toggle:(v:boolean)=>void}) {
  const unpaid=customers.filter(c=>due(c)>0);
  const list=onlyDue?unpaid:customers;
  return <><SectionTitle eyebrow="BOOKING HISTORY" title="Customers" text="Manage bookings, payments and tour groups." action="Record booking" onAction={onAdd}/>
    <div className="booking-filter">
      <button aria-pressed={!onlyDue} onClick={()=>toggle(false)}>All bookings · {customers.length}</button>
      <button aria-pressed={onlyDue} onClick={()=>toggle(true)}>Balance due · {unpaid.length}</button>
      <span>Outstanding <strong>{npr(unpaid.reduce((n,c)=>n+due(c),0))}</strong></span>
    </div>
    <div className="customer-grid">{list.map(c=><button className="panel customer" key={c.id} onClick={()=>onSelect(c)}>
      <div className="avatar large">{initials(c.name)}</div>
      <div><h3>{c.name}</h3><span>{c.booking}</span><p>{c.service} · {c.people||1} travelling{c.totalPaisa!=null&&(due(c)>0?" · "+npr(due(c))+" due":" · Paid in full")}</p></div>
      <em className={"stage "+(stageClass[c.status]||"blue")}>{c.status}</em><ChevronRight size={18}/>
    </button>)}</div>
    {!list.length&&<div className="empty panel">{onlyDue?"No matching balances due.":"No matching bookings."}</div>}</>
}

function Groups({groups,onAdd,onSelect}:{groups:Group[];onAdd:()=>void;onSelect:(g:Group)=>void}) { return <><SectionTitle eyebrow="LIVE OPERATIONS" title="Tour groups" text="Open a group for travellers, itinerary, hotel and trip updates." action="Create group" onAction={onAdd}/><div className="group-grid">{groups.map(g=><article className="panel group" key={g.id}><div className="flag big">{g.flag||<MapPinned size={24}/> }</div><h2>{g.title}</h2><div><span><UsersRound size={16}/>{g.people} travellers</span><span><CalendarDays size={16}/>{g.dates}</span></div><p data-status={g.status}><i/>{g.status}</p><button className="secondary" onClick={()=>onSelect(g)}>Open group</button></article>)}</div>{!groups.length&&<div className="empty panel">No matching tour groups.</div>}</> }

function Flights({flights,onAdd,onSelect}:{flights:FlightRecord[];onAdd:()=>void;onSelect:(f:FlightRecord)=>void}) { return <><SectionTitle eyebrow="TICKETING DESK" title="Upcoming flights" text="All customer flights booked or held through Ayan Holidays." action="Add flight" onAction={onAdd}/><div className="flight-summary"><div><Plane size={19}/><span>Next departure</span><strong>{flights[0]?`${flights[0].date} · ${flights[0].time}`:"Not scheduled"}</strong></div><div><Ticket size={19}/><span>Ticketed</span><strong>{flights.filter(f=>f.status==="Ticketed").length}</strong></div><div><WalletCards size={19}/><span>Action needed</span><strong>{flights.filter(f=>f.status!=="Ticketed").length}</strong></div></div><div className="flight-list">{flights.map(f=><button className="panel flight-card" key={f.id} onClick={()=>onSelect(f)}><div className="date-box"><strong>{f.date.split(" ")[0]}</strong><span>{f.date.split(" ")[1]}</span></div><div className="flight-route"><strong>{f.route}</strong><span>{f.airline} · {f.flightNo}</span></div><div className="flight-person"><strong>{f.passenger}</strong><span>PNR: {f.pnr}</span></div><div className="flight-time"><strong>{f.time}</strong><em className={`stage ${stageClass[f.status]}`}>{f.status}</em></div><ChevronRight size={18}/></button>)}</div>{!flights.length&&<div className="empty panel">No flights recorded yet.</div>}</> }

function Packages({packages,onAdd}:{packages:TourPackage[];onAdd:()=>void}) { return <><SectionTitle eyebrow="SALES LIBRARY" title="Tour packages" text="Package photos are stored in Cloudinary and details in MongoDB." action="Add package" onAction={onAdd}/><div className="package-grid">{packages.map((p,i)=><article className="package-card" key={p.id}><div className="package-image"><img src={p.image} alt={`${p.title} travel package`} style={{objectPosition:`${30+i*20}% center`}}/><b>{p.tag}</b></div><div><span><Globe2 size={15}/>{p.location}</span><h2>{p.title}</h2><p>{p.description}</p><footer><b>{p.days}</b><strong>{p.price}</strong></footer></div></article>)}</div>{!packages.length&&<div className="empty panel">No tour packages yet.</div>}</> }

function Messages({notify}:{notify:(m:string)=>void}) {
  const [sending,setSending]=useState(false);
  async function sendEmail(event:FormEvent<HTMLFormElement>){event.preventDefault();const form=event.currentTarget;const d=new FormData(form);setSending(true);try{await apiRequest("/notifications/email",{method:"POST",body:JSON.stringify({to:d.get("to"),subject:d.get("subject"),message:d.get("message")})});form.reset();notify("Email notification sent");}catch(error){notify(error instanceof Error?error.message:"Email could not be sent");}finally{setSending(false)}}
  return <><SectionTitle eyebrow="COMMUNICATIONS" title="Email notifications" text="Send service updates to clients and staff through Resend."/><section className="panel email-compose"><div className="email-compose-head"><div className="integration-icon"><Mail size={22}/></div><div><h2>New email notification</h2><p>Use this for booking confirmations, trip updates and staff notices.</p></div></div><form className="lead-form" onSubmit={sendEmail}><label>Recipient email<input name="to" type="email" required placeholder="client@example.com"/></label><label>Subject<input name="subject" required placeholder="Your Ayan Holidays booking update"/></label><label>Message<textarea name="message" required rows={6} placeholder="Write the update here…"/></label><button className="primary wide" disabled={sending}><Send size={17}/>{sending?"Sending…":"Send email"}</button></form></section></>;
}

function Integrations({services}:{services:{mongodb:string;cloudinary:string;resend:string}}) { return <><SectionTitle eyebrow="CONNECTIONS" title="Integrations" text="Live service status for this local Ayan Holidays installation."/><div className="integration-grid"><Integration icon={Cloud} title="Cloudinary" text="Package and document images" fields="Credentials stored locally" status={services.cloudinary}/><Integration icon={Globe2} title="MongoDB Atlas" text="Production customer data" fields="ayan_holidays_crm database" status={services.mongodb}/><Integration icon={Mail} title="Resend Email" text="Staff invitations and client notifications" fields="Server-side API credential" status={services.resend}/><Integration icon={Globe2} title="Meta Business" text="Facebook and Instagram inbox" fields="Not connected" status="pending"/></div><div className="security-note"><Sparkles size={19}/><div><strong>Protected local backend</strong><span>Passwords are hashed, sessions use HttpOnly cookies, and secrets never reach the browser.</span></div></div></> }

function Team({currentUser,notify}:{currentUser:AppUser;notify:(m:string)=>void}) {
  const [users,setUsers]=useState<AppUser[]>([]); const [loading,setLoading]=useState(true); const [saving,setSaving]=useState(false);
  const refresh=()=>apiRequest<{users:AppUser[]}>("/staff").then(data=>setUsers(data.users)).catch(error=>notify(error instanceof Error?error.message:"Could not load users")).finally(()=>setLoading(false));
  useEffect(()=>{void refresh()},[]);
  async function invite(event:FormEvent<HTMLFormElement>){event.preventDefault();const form=event.currentTarget;const d=new FormData(form);const permissions=permissionOptions.filter(x=>d.get(x.value)==="on").map(x=>x.value);setSaving(true);try{const result=await apiRequest<{user:AppUser;emailSent:boolean;emailError:string}>("/staff",{method:"POST",body:JSON.stringify({name:d.get("name"),email:d.get("email"),role:d.get("role"),permissions})});setUsers(v=>[...v,result.user]);form.reset();notify(result.emailSent?"Staff account created and invitation sent":`Account created, but email was not delivered: ${result.emailError}`);}catch(error){notify(error instanceof Error?error.message:"Could not create staff account");}finally{setSaving(false)}}
  return <><SectionTitle eyebrow="ACCESS CONTROL" title="Team & permissions" text="Invite staff and decide exactly which CRM areas they can access."/><div className="team-layout"><section className="panel invite-panel"><div className="team-heading"><UserPlus size={22}/><div><h2>Add a team member</h2><p>An email invitation will let them create their own password.</p></div></div><form className="lead-form" onSubmit={invite}><label>Full name<input name="name" required placeholder="Staff member name"/></label><label>Email address<input name="email" type="email" required placeholder="staff@ayanholidays.com"/></label><label>Role<select name="role"><option value="staff">Staff</option><option value="admin">Admin</option></select></label><fieldset className="permission-field"><legend>Choose access</legend>{permissionOptions.map(item=><label className="permission-option" key={item.value}><input type="checkbox" name={item.value}/><span><strong>{item.label}</strong><small>{item.text}</small></span></label>)}</fieldset><button className="primary wide" disabled={saving}><Mail size={17}/>{saving?"Creating account…":"Create & email invitation"}</button></form></section><section className="team-list"><div className="team-list-title"><h2>Team members</h2><span>{users.length} account{users.length===1?"":"s"}</span></div>{loading&&<div className="panel empty">Loading team…</div>}{users.map(member=><StaffAccessCard key={member.id} member={member} isCurrent={member.id===currentUser.id} notify={notify} onSaved={saved=>setUsers(v=>v.map(x=>x.id===saved.id?saved:x))}/>)}</section></div></>;
}

function StaffAccessCard({member,isCurrent,notify,onSaved}:{member:AppUser;isCurrent:boolean;notify:(m:string)=>void;onSaved:(u:AppUser)=>void}) {
  const [permissions,setPermissions]=useState<Permission[]>(member.permissions); const [role,setRole]=useState(member.role); const [saving,setSaving]=useState(false); const locked=member.role==="super_admin";
  function toggle(value:Permission){setPermissions(v=>v.includes(value)?v.filter(x=>x!==value):[...v,value])}
  async function save(){setSaving(true);try{const result=await apiRequest<{user:AppUser}>(`/staff/${member.id}`,{method:"PATCH",body:JSON.stringify({role,permissions})});onSaved(result.user);notify(`Access updated for ${member.name}`);}catch(error){notify(error instanceof Error?error.message:"Access update failed");}finally{setSaving(false)}}
  return <article className="panel staff-card"><header><div className="avatar">{initials(member.name)}</div><div><h3>{member.name}{isCurrent&&<small> You</small>}</h3><p>{member.email}</p></div><em className={`account-status ${member.status}`}>{member.status}</em></header><div className="staff-role"><label>Role<select value={role} disabled={locked} onChange={e=>setRole(e.target.value as AppUser["role"])}>{locked&&<option value="super_admin">Super Admin</option>}<option value="admin">Admin</option><option value="staff">Staff</option></select></label></div><div className="permission-pills">{permissionOptions.map(item=><label key={item.value} className={permissions.includes(item.value)?"enabled":""}><input type="checkbox" checked={permissions.includes(item.value)} disabled={locked} onChange={()=>toggle(item.value)}/>{item.label}</label>)}</div>{!locked&&<button className="secondary wide" onClick={save} disabled={saving}>{saving?"Saving…":"Save access"}</button>}{locked&&<div className="super-note"><LockKeyhole size={15}/>Full access is permanently enabled for the super admin.</div>}</article>;
}

function AuthScreen({onLogin}:{onLogin:(user:AppUser)=>void}) {
  const params=typeof window!=="undefined"?new URLSearchParams(window.location.search):new URLSearchParams(); const invite=params.get("invite"); const reset=params.get("reset");
  const [mode,setMode]=useState<"login"|"forgot"|"token">((invite||reset)?"token":"login"); const [message,setMessage]=useState(""); const [busy,setBusy]=useState(false);
  async function submit(event:FormEvent<HTMLFormElement>){event.preventDefault();const d=new FormData(event.currentTarget);setBusy(true);setMessage("");try{if(mode==="login"){const result=await apiRequest<{user:AppUser}>("/auth/login",{method:"POST",body:JSON.stringify({email:d.get("email"),password:d.get("password")})});onLogin(result.user);return}if(mode==="forgot"){const result=await apiRequest<{message:string}>("/auth/forgot",{method:"POST",body:JSON.stringify({email:d.get("email")})});setMessage(result.message);return}const password=String(d.get("password"));if(password!==String(d.get("confirm")))throw new Error("Passwords do not match");await apiRequest(invite?"/auth/accept-invite":"/auth/reset",{method:"POST",body:JSON.stringify({token:invite||reset,password})});window.history.replaceState({},"",window.location.pathname);setMode("login");setMessage("Password saved. You can now sign in.");}catch(error){setMessage(error instanceof Error?error.message:"Something went wrong");}finally{setBusy(false)}}
  return <div className="auth-screen"><section className="auth-card"><img src="/ayan-logo.jpg" alt="Ayan Holidays"/><div className="auth-lock"><LockKeyhole size={22}/></div><h1>{mode==="login"?"Secure CRM sign in":mode==="forgot"?"Reset your password":invite?"Accept your invitation":"Choose a new password"}</h1><p>{mode==="login"?"Authorized Ayan Holidays staff only.":mode==="forgot"?"We’ll send a secure reset link to your email.":"Use at least 10 characters for your new password."}</p><form className="lead-form auth-form" onSubmit={submit}>{mode==="login"&&<><label>Email<input name="email" type="email" required autoComplete="username"/></label><label>Password<input name="password" type="password" required autoComplete="current-password"/></label></>}{mode==="forgot"&&<label>Email<input name="email" type="email" required/></label>}{mode==="token"&&<><label>New password<input name="password" type="password" minLength={10} required autoComplete="new-password"/></label><label>Confirm password<input name="confirm" type="password" minLength={10} required autoComplete="new-password"/></label></>}<button className="primary wide" disabled={busy}>{busy?"Please wait…":mode==="login"?"Sign in":mode==="forgot"?"Send reset link":"Save password"}</button></form>{message&&<div className="auth-message">{message}</div>}{mode!=="token"&&<button className="auth-link" onClick={()=>{setMode(mode==="login"?"forgot":"login");setMessage("")}}>{mode==="login"?"Forgot password?":"Back to sign in"}</button>}<footer>Protected by encrypted passwords and secure sessions.</footer></section></div>;
}

function DetailSheet({detail,onClose,children}:{detail:Detail;onClose:()=>void;children:React.ReactNode}) {
  return <Sheet open={Boolean(detail)} onOpenChange={open=>!open&&onClose()}><SheetContent className="detail-sheet"><SheetHeader>{detail&&<><div className="detail-kicker">{detail.kind}</div><SheetTitle className="detail-title">{detailTitle(detail)}</SheetTitle><SheetDescription>{detail.kind === "lead" ? detail.item.interest : detail.kind === "customer" ? detail.item.booking : detail.kind === "group" ? detail.item.destination : detail.item.route}</SheetDescription></>}</SheetHeader>{detail&&<div key={detail.kind+detail.item.id} className="detail-body">{children}</div>}</SheetContent></Sheet>;
}
function detailTitle(detail:Exclude<Detail,null>) { if(detail.kind==="group")return detail.item.title; if(detail.kind==="flight")return detail.item.passenger; return detail.item.name; }
function LeadDetail({lead}:{lead:Lead}) { return <><div className="detail-status" style={{marginTop:24}}><em className={`stage ${stageClass[lead.stage]}`}>{lead.stage}</em><span>Owner: {lead.owner}</span></div><DetailGrid items={[["Phone",lead.phone],["Source",lead.source],["Next follow-up",lead.followUp?.replace("T"," ")],["Interested in",lead.interest]]}/><DetailBlock title="Latest note"><p>{lead.note}</p></DetailBlock>{!!lead.history?.length&&<DetailBlock title="Activity"><Timeline items={[...lead.history].reverse()}/></DetailBlock>}</> }
function CustomerDetail({customer}:{customer:Customer}) { return <><div className="detail-status"><em className={`stage ${stageClass[customer.status] || "blue"}`}>{customer.status}</em><span>{customer.service}</span></div><DetailGrid items={[["Phone",customer.phone],["Email",customer.email||"—"],["Total",customer.totalPaisa==null?customer.total||"—":npr(customer.totalPaisa)],["Paid",customer.paidPaisa==null?customer.paid||"—":npr(customer.paidPaisa)],["Travellers",String(customer.people||1)],["Booking",customer.booking],...(customer.passport?[["Passport",customer.passport]]:[])]}/></> }
function GroupDetail({group}:{group:Group}) { return <><div className="group-hero"><span>{group.flag||<MapPinned/>}</span><div><strong>{group.status}</strong><small>{group.dates}</small></div></div><DetailGrid items={[["Destination",group.destination],["Travellers",String(group.people)],["Coordinator",group.coordinator||"—"],["Hotel",group.hotel||"—"]]}/><DetailBlock title="Travellers"><div className="traveller-list">{(group.travellers||[]).map((x,i)=><span key={i}><UserRound size={15}/>{x}</span>)}{!!group.unnamed&&<span>{group.unnamed} names pending</span>}</div></DetailBlock><DetailBlock title="Itinerary">{group.itinerary?.length?<Timeline items={group.itinerary} latest={false}/>:<p>No itinerary entered.</p>}</DetailBlock></> }
function FlightDetail({flight}:{flight:FlightRecord}) { return <><div className="flight-detail-route"><span>{flight.route.split(" → ")[0]}</span><Plane/><span>{flight.route.split(" → ").at(-1)}</span></div><div className="detail-status"><em className={`stage ${stageClass[flight.status]}`}>{flight.status}</em><span>PNR: {flight.pnr}</span></div><DetailGrid items={[["Passenger",flight.passenger],["Date",flight.date],["Departure",flight.time],["Airline",flight.airline],["Flight",flight.flightNo],["Route",flight.route]]}/><DetailBlock title="Checklist"><Timeline items={["Passenger details verified","Fare and baggage shared",flight.status==="Ticketed"?"E-ticket issued":"Ticket issuance pending"]}/></DetailBlock></> }
function DetailGrid({items}:{items:string[][]}) { return <div className="detail-grid">{items.map(([label,value])=><div key={label}><span>{label}</span><strong>{value}</strong></div>)}</div> }
function DetailBlock({title,children}:{title:string;children:React.ReactNode}) { return <section className="detail-block"><h3>{title}</h3>{children}</section> }
function Timeline({items,latest=true}:{items:string[];latest?:boolean}) { return <div className="timeline">{items.map((x,i)=><div key={i}><i/><span>{x}</span>{latest&&i===0&&<small>Latest</small>}</div>)}</div> }

function MobileBar({section,permissions,changeSection,openMenu}:{section:Section;permissions:Permission[];changeSection:(s:Section)=>void;openMenu:()=>void}) { const items:[Section,typeof LayoutDashboard][]=[["Dashboard",LayoutDashboard],["Leads",TrendingUp],["Customers",UserRound],["Flights",Plane]]; const visible=items.filter(([label])=>!sectionPermission[label]||permissions.includes(sectionPermission[label]!)); return <nav className="mobile-bar" aria-label="Mobile navigation">{visible.map(([label,Icon])=><button key={label} className={section===label?"active":""} onClick={()=>changeSection(label)}><Icon size={20}/><span>{label}</span></button>)}<button onClick={openMenu}><Menu size={20}/><span>More</span></button></nav> }
function Stat({icon:Icon,label,value,note,tone}:{icon:typeof TrendingUp;label:string;value:string;note:string;tone:string}) { return <div className="stat"><div className={`stat-icon ${tone}`}><Icon size={21}/></div><div><span>{label}</span><strong>{value}</strong><small>{note}</small></div></div> }
function PanelHead({title,action,onClick}:{title:string;action:string;onClick:()=>void}) { return <div className="panel-head"><h2>{title}</h2><button onClick={onClick}>{action}<ChevronRight size={16}/></button></div> }
function Integration({icon:Icon,title,text,fields,status}:{icon:typeof Cloud;title:string;text:string;fields:string;status:string}) { const live=status==="connected"||status==="configured"; const offline=status==="offline"||status==="unavailable"; const stateClass=live?"connected":status==="checking"?"checking":offline?"offline":"pending"; const label=live?(status==="configured"?"Configured":"Connected"):status==="checking"?"Checking":offline?"Offline":"Pending"; return <article className="panel integration"><div className="integration-icon"><Icon size={22}/></div><div><h3>{title}</h3><p>{text}</p><span>{fields}</span></div><em className={`service-state ${stateClass}`}><i/>{label}</em></article> }
function SectionTitle({eyebrow,title,text,action,onAction}:{eyebrow:string;title:string;text:string;action?:string;onAction?:()=>void}) { return <div className="section-title"><div><p className="eyebrow">{eyebrow}</p><h1>{title}</h1><span>{text}</span></div>{action&&<button className="primary" onClick={onAction}><Plus size={18}/>{action}</button>}</div> }
function EmptyInline({text}:{text:string}) { return <div className="empty-inline"><Sparkles size={18}/><span>{text}</span></div> }
function initials(name:string) { return name.split(" ").filter(Boolean).slice(0,2).map(x=>x[0]).join("")||"AH"; }
