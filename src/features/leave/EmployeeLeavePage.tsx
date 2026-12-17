import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, CircleCheck, Clock3, ShieldCheck, Send, Umbrella } from "lucide-react";
import type { Attendance, Leave, NotifyFn, User } from "../../types";
import { api, formatDate } from "../../services/api";
import { Button } from "../../components/ui/Button";
import { CustomDatePicker } from "../../components/ui/CustomDatePicker";

function calculateWorkingDaysClient(
  start: string,
  end: string,
  holidays: ReadonlySet<string> = new Set()
): number {
  if (!start || !end || start > end) return 0;
  let count = 0;
  const cur = new Date(`${start}T12:00:00Z`);
  const stop = new Date(`${end}T12:00:00Z`);
  while (cur <= stop) {
    const dayOfWeek = cur.getUTCDay();
    const dayOfMonth = cur.getUTCDate();
    const dateStr = cur.toISOString().slice(0, 10);
    const isSunday = dayOfWeek === 0;
    const isSecondSat = dayOfWeek === 6 && dayOfMonth >= 8 && dayOfMonth <= 14;
    const isHoliday = holidays.has(dateStr);
    if (!isSunday && !isSecondSat && !isHoliday) {
      count++;
    }
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return count;
}

type Holiday = { id: number; holidayDate: string; name: string; kind?: "government" | "ceo" | "legacy"; sourceUrl?: string | null; note?: string | null };
type Observance = { date: string; name: string; icon: string; sourceUrl?: string | null };
type CompanyCalendar = { today: string; timezone: string; holidays: Holiday[]; observances: Observance[] };
type Quota = { year: number; entitled: number; used: number; remaining: number };
const reasons = [
  { id: "personal", label: "Personal work" }, { id: "medical", label: "Medical / health" },
  { id: "family", label: "Family function" }, { id: "emergency", label: "Emergency" },
  { id: "travel", label: "Travel" }, { id: "festival", label: "Festival / occasion" },
  { id: "other", label: "Other — please specify" },
];
function holidaySymbol(name: string) {
  const value = name.toLowerCase();
  if (/independence|republic|gandhi|constitution/.test(value)) return "🇮🇳";
  if (/bhogi/.test(value)) return "🔥";
  if (/sankranti|pongal/.test(value)) return "🪁";
  if (/kanuma/.test(value)) return "🐄";
  if (/shivaratri|sivaratri/.test(value)) return "🔱";
  if (/holi/.test(value)) return "🎨";
  if (/ugadi/.test(value)) return "🌿";
  if (/rama navami|srirama/.test(value)) return "🏹";
  if (/varalakshmi|vara lakshmi/.test(value)) return "🪷";
  if (/krishna|janmashtami/.test(value)) return "🪈";
  if (/vinayaka|ganesh|chavithi/.test(value)) return "🐘";
  if (/durgashtami|durga ashtami/.test(value)) return "🌺";
  if (/vijaya dasami|dussehra|dasara/.test(value)) return "🏹";
  if (/diwali|deepavali|karthika/.test(value)) return "🪔";
  if (/christmas/.test(value)) return "🎄";
  if (/eid|ramzan|bakrid|muharram|milad/.test(value)) return "🌙";
  if (/ambedkar|jagjivan/.test(value)) return "📘";
  if (/good friday/.test(value)) return "✝️";
  return "🎉";
}
function toDateKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")}`;
}
export function EmployeeLeavePage({ user, notify }: {
  user: User; notify: NotifyFn;
}) {
  const [rows, setRows] = useState<Leave[]>([]);
  const [holidays, setHolidays] = useState<Holiday[]>([]);
  const [observances, setObservances] = useState<Observance[]>([]);
  const [today, setToday] = useState("");
  const [hasCheckedInToday, setHasCheckedInToday] = useState(false);
  const [companyTimezone, setCompanyTimezone] = useState("Asia/Kolkata");
  const [calendarInitialized, setCalendarInitialized] = useState(false);
  const [quota, setQuota] = useState<Quota|null>(null);
  const [month, setMonth] = useState(()=>new Date(new Date().getFullYear(),new Date().getMonth(),1));
  const [form, setForm] = useState({ reasonCategory:"", details:"", startDate:"", endDate:"" });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [selectedDate, setSelectedDate] = useState<string|null>(null);

  const load = useCallback(async ()=>{
    try {
      const [requests, calendar, yearlyQuota, attendanceRows] = await Promise.all([
        api<Leave[]>("/api/leave"),
        api<CompanyCalendar>("/api/company-calendar"),
        api<Quota>("/api/personal-leave/quota"),
        api<Attendance[]>("/api/attendance?scope=own"),
      ]);
      setRows(requests);setHolidays(calendar.holidays);
      setObservances(calendar.observances);setToday(calendar.today);
      setHasCheckedInToday(attendanceRows.some((row) => row.date === calendar.today));
      setCompanyTimezone(calendar.timezone);
      setQuota(yearlyQuota);
      setError("");
    } catch (err) { setError(err instanceof Error ? err.message : "Could not load leave calendar."); }
  }, []);
  useEffect(()=>{void load();},[load]);
  // Obtain today's date from the backend's configured company timezone.
  // Refresh after midnight and on return to the tab, even if the page stays open.
  useEffect(() => {
    let active = true;
    async function refreshToday() {
      try {
        const [latest, attendanceRows] = await Promise.all([
          api<CompanyCalendar>("/api/company-calendar"),
          api<Attendance[]>("/api/attendance?scope=own"),
        ]);
        if (!active) return;
        setToday(latest.today);
        setHasCheckedInToday(attendanceRows.some((row) => row.date === latest.today));
        setCompanyTimezone(latest.timezone);
        setHolidays(latest.holidays);
        setObservances(latest.observances);
      } catch { /* Keep the last confirmed server date if temporarily offline. */ }
    }
    const timer = window.setInterval(() => { void refreshToday(); }, 60000);
    const onVisible = () => { if (document.visibilityState === "visible") void refreshToday(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { active = false; window.clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, []);
  useEffect(() => {
    if (!calendarInitialized && /^\d{4}-\d{2}-\d{2}$/.test(today)) {
      const [year, monthNo] = today.split("-").map(Number);
      setMonth(new Date(year,monthNo-1,1));
      setCalendarInitialized(true);
    }
  }, [today,calendarInitialized]);
  // The annual exemption belongs to the year of the requested date, not
  // necessarily the employee's current calendar year.
  useEffect(() => {
    const selectedYear = form.startDate?.slice(0, 4);
    let active = true;
    const endpoint = selectedYear
      ? `/api/personal-leave/quota?year=${selectedYear}`
      : "/api/personal-leave/quota";
    void api<Quota>(endpoint)
      .then((result) => { if (active) setQuota(result); })
      .catch((cause) => {
        if (active) setError(cause instanceof Error ? cause.message : "Could not load yearly leave allowance.");
      });
    return () => { active = false; };
  }, [form.startDate]);

  const holidayMap = useMemo(()=>new Map(holidays.map(item=>[item.holidayDate,item])),[holidays]);
  const observanceMap = useMemo(()=>{
    const map = new Map<string,Observance[]>();
    for (const item of observances) map.set(item.date,[...(map.get(item.date)||[]),item]);
    return map;
  },[observances]);
  const leaveDays = useMemo(()=>{
    const map=new Map<string,Leave[]>();
    for(const row of rows){
      if(row.status==="rejected" || row.status==="cancelled") continue;
      const cursor=new Date(`${row.startDate}T12:00:00Z`);
      const end=new Date(`${row.endDate}T12:00:00Z`);
      for(let i=0;i<370&&cursor<=end;i++,cursor.setUTCDate(cursor.getUTCDate()+1)){
        const key=cursor.toISOString().slice(0,10);
        map.set(key,[...(map.get(key)||[]),row]);
      }
    }
    return map;
  },[rows]);

  const days = useMemo(()=>{
    const first=new Date(month.getFullYear(),month.getMonth(),1);
    const offset=first.getDay();
    const length=new Date(month.getFullYear(),month.getMonth()+1,0).getDate();
    return Array.from({length:Math.ceil((offset+length)/7)*7},(_,index)=>{
      const cell=new Date(month.getFullYear(),month.getMonth(),index-offset+1);
      return {key:toDateKey(cell),date:cell.getDate(),inMonth:cell.getMonth()===month.getMonth(),weekDay:cell.getDay()};
    });
  },[month]);
  const requestWorkingDays=form.startDate&&form.endDate?
    calculateWorkingDaysClient(form.startDate,form.endDate,new Set(holidays.map(x=>x.holidayDate))):0;
  const checkedInLeaveConflict = Boolean(
    hasCheckedInToday && today && form.startDate && form.endDate &&
    form.startDate <= today && form.endDate >= today
  );
  const chosen=selectedDate?{holiday:holidayMap.get(selectedDate),observances:observanceMap.get(selectedDate)||[],leaves:leaveDays.get(selectedDate)||[]}:null;

  async function submit(event:FormEvent){
    event.preventDefault();setSubmitting(true);setError("");
    try {
      const outcome=await api<{status:string;exemption:boolean}>("/api/personal-leave",{
        method:"POST",body:JSON.stringify(form),
      });
      notify(outcome.exemption
        ?"Your annual exemption day was recorded."
        :"Your leave request was submitted for CEO approval.");
      setForm({reasonCategory:"",details:"",startDate:"",endDate:""});
      await load();
    } catch (err) {setError(err instanceof Error?err.message:"Unable to submit leave.");}
    finally {setSubmitting(false);}
  }
  return (
    <div className="page-content employee-hub">
      <header className="hub-page-header">
        <div className="hub-heading-icon"><CalendarDays size={26} aria-hidden="true"/></div>
        <div><p className="hub-eyebrow">TIME OFF</p><h1>Leave &amp; Calendar</h1>
          <p>Submit time-off requests quickly and view upcoming company holidays, {user.name}.</p></div>
      </header>
      {error&&<p className="form-error-banner" role="alert">{error}</p>}
      <div className="hub-leave-workspace">
        <div className="hub-leave-main">
          <section className="hub-card hub-request-priority-card">
            <div className="hub-card-title"><Send size={20}/><div><h2>Request time off</h2><p>Tell us why and select the dates you need.</p></div></div>
            <form onSubmit={submit} className="hub-leave-form">
              <label>Reason for leave
                <select required value={form.reasonCategory} onChange={event=>setForm({...form,reasonCategory:event.target.value})}>
                  <option value="">Select a reason</option>
                  {reasons.map(r=><option key={r.id} value={r.id}>{r.label}</option>)}
                </select>
              </label>
              {(form.reasonCategory==="other"||Boolean(form.reasonCategory))&&
                <label>{form.reasonCategory==="other"?"Please mention your reason (required)":"Additional details (optional)"}
                  <textarea rows={3} required={form.reasonCategory==="other"} minLength={form.reasonCategory==="other"?3:undefined}
                    maxLength={1000} placeholder="Give context for your request" value={form.details}
                    onChange={event=>setForm({...form,details:event.target.value})}/>
                </label>}
              <div className="hub-date-range">
                <label>From date<CustomDatePicker required value={form.startDate} onChange={value=>setForm({...form,startDate:value})} placeholder="Start date"/></label>
                <label>To date<CustomDatePicker required value={form.endDate} minDate={form.startDate||undefined} onChange={value=>setForm({...form,endDate:value})} placeholder="End date"/></label>
              </div>
              {requestWorkingDays>0&&<p className="hub-workdays-preview">{requestWorkingDays} scheduled working day(s) requested. {requestWorkingDays===1&&quota?.remaining?"Eligible for your annual exemption.":"Requires CEO approval."}</p>}
              {hasCheckedInToday && (
                <p className="notice notice-info compact-notice" role="status">
                  Attendance is already recorded for today. Leave requests cannot include {formatDate(today)}.
                </p>
              )}
              {checkedInLeaveConflict && (
                <p className="form-error-banner" role="alert">
                  This date range includes a day you have already checked in. Remove today from the leave request.
                </p>
              )}
              <div className="hub-save-actions">
                <Button variant="secondary" type="button" onClick={()=>setForm({reasonCategory:"",details:"",startDate:"",endDate:""})}>Clear</Button>
                <Button type="submit" disabled={submitting||requestWorkingDays===0||checkedInLeaveConflict}><Send size={15}/> {submitting?"Submitting…":"Submit Request"}</Button>
              </div>
            </form>
          </section>

          <section className="hub-card">
            <div className="hub-card-title"><ShieldCheck size={19}/><div><h2>My leave requests</h2><p>Track exemption days and CEO decisions.</p></div></div>
            {rows.length? <div className="hub-request-list">
              {rows.map(row=><div key={row.id} className="hub-request-row">
                <div><strong>{row.reason}</strong><small>{formatDate(row.startDate)} – {formatDate(row.endDate)}</small></div>
                <span className={`hub-request-status ${row.status}`}>{row.exemptionDay?"Exemption · ":""}{row.status==="cancelled"?"revoked":row.status}</span>
              </div>)}
            </div>:<div className="hub-empty-state"><CalendarDays size={40}/><h3>No leave requests yet</h3>
              <p>Your personal leaves and CEO decisions will appear here when you apply.</p></div>}
          </section>
        </div>

        <div className="hub-leave-side">
          <section className="hub-card hub-calendar-card is-compact">
            <div className="hub-calendar-header">
              <div className="hub-card-title"><CalendarDays size={18}/><div><h2>Company holiday calendar</h2>
                <p>Holidays, weekly offs &amp; your leave dates</p>
                {today && <p className="calendar-today-caption" role="status">
                  Today: <strong>{new Intl.DateTimeFormat("en-IN", {
                    day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
                  }).format(new Date(`${today}T12:00:00.000Z`))}</strong> · {companyTimezone}
                </p>}</div></div>
              <div className="hub-month-nav">
                <button type="button" aria-label="Previous month" onClick={()=>setMonth(new Date(month.getFullYear(),month.getMonth()-1,1))}><ChevronLeft size={16}/></button>
                <strong>{new Intl.DateTimeFormat("en-IN",{month:"long",year:"numeric"}).format(month)}</strong>
                <button type="button" className="calendar-today-nav" onClick={()=>{
                  if (today) { const [y,m]=today.split("-").map(Number); setMonth(new Date(y,m-1,1)); setSelectedDate(today); }
                }} aria-label="Jump to today's date">Today</button>
                <button type="button" aria-label="Next month" onClick={()=>setMonth(new Date(month.getFullYear(),month.getMonth()+1,1))}><ChevronRight size={16}/></button>
              </div>
            </div>
            <div className="hub-calendar-grid" role="group" aria-label="Monthly leave and holiday calendar">
              {["S","M","T","W","T","F","S"].map((day, idx)=><div key={`${day}-${idx}`} className="hub-calendar-weekday">{day}</div>)}
              {days.map(day=>{
                const holiday=holidayMap.get(day.key);
                const dayObservances=observanceMap.get(day.key)||[];
                const personal=leaveDays.get(day.key);
                const isToday=day.key===today;
                const hasApproved=personal?.some(row=>row.status==="approved");
                const isWeeklyOff=day.weekDay===0||(day.weekDay===6&&day.date>=8&&day.date<=14);
                return <button key={day.key} type="button" title={[day.key,isToday?"Today":"",holiday?.name,dayObservances.map(r=>r.name).join(", "),personal?.map(r=>`${r.reason}: ${r.status}`).join(", "),isWeeklyOff?"Weekly off":""].filter(Boolean).join(" · ")}
                  aria-label={`${day.key}${isToday?", today":""}${holiday?", company holiday: "+holiday.name:""}${dayObservances.length?", observance: "+dayObservances.map(r=>r.name).join(", "):""}${personal?.length?", personal leave "+personal.map(r=>r.status).join(", "):""}`}
                  aria-current={isToday ? "date" : undefined}
                  aria-pressed={selectedDate===day.key}
                  onClick={()=>setSelectedDate(day.key)}
                  className={["hub-calendar-day",!day.inMonth?"out-month":"",holiday?"holiday-day":"",holiday?.kind==="ceo"?"ceo-closure-day":"",!holiday&&dayObservances.length?"observance-day":"",personal?.length?(hasApproved?"personal-approved":"personal-pending"):"",isWeeklyOff?"weekly-off":"",isToday?"calendar-is-today":"",selectedDate===day.key?"selected-day":""].filter(Boolean).join(" ")}>
                  <span className="calendar-date-number">{day.date}</span>
                  {(holiday||dayObservances.length>0||personal?.length)&&(
                    <span className="calendar-compact-dots" aria-hidden="true">
                      {holiday&&<span className="cal-tiny-glyph">{holiday.kind==="ceo"?"🏢":holidaySymbol(holiday.name)}</span>}
                      {!holiday&&dayObservances.length>0&&<span className="cal-tiny-glyph">{dayObservances[0].icon}</span>}
                      {personal?.length&&<span className="personal-glyph">{hasApproved?"●":"◌"}</span>}
                    </span>
                  )}
                </button>;
              })}
            </div>
            <div className="hub-calendar-legend">
              <span><span className="legend-symbol today">●</span> Today</span>
              <span><span className="legend-symbol govt">🪔</span> Holiday</span>
              <span><span className="legend-symbol personal">●</span> Approved</span>
              <span><span className="legend-symbol pending">◌</span> Pending</span>
              <span><span className="legend-symbol weekly">·</span> Off</span>
            </div>
            {chosen&&<div className="hub-selected-date" role="status">
              <strong>{formatDate(selectedDate!)}</strong>
              {chosen.holiday&&<span>Company holiday: {chosen.holiday.name}{chosen.holiday.kind==="ceo"?" (declared by CEO)":""}</span>}
              {chosen.observances.map(item=><span key={item.name}>Festival observance: {item.icon} {item.name}</span>)}
              {chosen.leaves.map(row=><span key={row.id}>Your leave: {row.reason} — {row.status}</span>)}
              {!chosen.holiday&&!chosen.leaves.length&&!chosen.observances.length&&<span>No leave or holiday recorded.</span>}
            </div>}
          </section>

          <aside className="hub-policy-card is-compact">
            <div className="hub-card-title"><ShieldCheck size={19}/><div><h2>Company leave policy</h2><p>Annual exemption rules</p></div></div>
            <p><CircleCheck size={15}/> Government holidays are non-working days.</p>
            <p><Umbrella size={15}/> 1 annual exemption day per calendar year.</p>
            <p><Clock3 size={15}/> Additional leave requests go to CEO review.</p>
            <div className="hub-quota"><strong>{quota?.remaining??"—"} of 1</strong><span>Exemption day left in {quota?.year??new Date().getFullYear()}</span></div>
            <small>Company timezone: {companyTimezone}.</small>
          </aside>
        </div>
      </div>
    </div>
  );
}
