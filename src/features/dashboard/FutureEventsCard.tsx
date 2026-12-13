import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ArrowUpRight, CalendarDays, Clock3, Plus, Trash2, X } from "lucide-react";
import type { Dashboard, NotifyFn, User } from "../../types";
import { api } from "../../services/api";
import { playNotificationSound } from "../../services/sound";
import { CustomDatePicker } from "../../components/ui/CustomDatePicker";
import { UserAvatar } from "../../components/ui/UserAvatar";

type CompanyEvent = {
  id: number;
  title: string;
  description: string;
  eventDate: string;
  startTime: string;
  endTime: string;
  audience: string;
  startAtUtc?: string | null;
};

type ActivePerson = NonNullable<Dashboard["activePeople"]>[number];

export interface FutureEventsCardProps {
  user: User;
  notify: NotifyFn;
  today: string;
  people?: ActivePerson[];
}

function formatEventDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  return new Intl.DateTimeFormat("en-US", {
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

export function FutureEventsCard({ user, notify, today, people = [] }: FutureEventsCardProps) {
  const [events, setEvents] = useState<CompanyEvent[]>([]);
  const [showAll, setShowAll] = useState(false);
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [eventDate, setEventDate] = useState(today);
  const [startTime, setStartTime] = useState("14:00");
  const [endTime, setEndTime] = useState("15:00");

  const canManage = user.role === "ceo" || user.role === "team_lead";

  const load = useCallback(async () => {
    try {
      const rows = await api<CompanyEvent[]>("/api/events");
      setEvents(rows);
    } catch {
      setEvents([]);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    try {
      const created = await api<{ ok: true; id: number; startingSoon?: boolean }>("/api/events", {
        method: "POST",
        body: JSON.stringify({ title, description, eventDate, startTime, endTime }),
      });
      notify("Event added to Future Events.");
      if (!created?.startingSoon) {
        playNotificationSound();
      }
      window.dispatchEvent(new Event("metaminds:refresh-notifications"));
      window.dispatchEvent(new Event("metaminds:events-updated"));
      setTitle("");
      setDescription("");
      setEventDate(today);
      setAdding(false);
      await load();
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not create event.", "error");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id: number) {
    try {
      await api(`/api/events/${id}`, { method: "DELETE", body: JSON.stringify({}) });
      notify("Event removed.");
      window.dispatchEvent(new Event("metaminds:events-updated"));
      await load();
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not remove event.", "error");
    }
  }

  const upcomingEvents = events.filter((ev) => !today || ev.eventDate >= today);
  const defaultEvents = upcomingEvents.length > 0 ? upcomingEvents : events;
  const visibleEvents = showAll ? events : defaultEvents;
  const avatarSample = people.slice(0, 2);
  const extraCount = Math.max(0, people.length - 2);

  return (
    <section className="panel fe-panel">
      <div className="fe-header">
        <div className="fe-title-group">
          <span className="fe-title-badge" aria-hidden="true">
            <CalendarDays size={16} />
          </span>
          <h2>Future Events</h2>
        </div>
        <div className="fe-header-actions">
          {canManage && (
            <button
              type="button"
              className="fe-add-btn"
              onClick={() => setAdding((prev) => !prev)}
            >
              {adding ? <X size={14} /> : <Plus size={14} />}
              {adding ? "Cancel" : "Add event"}
            </button>
          )}
          <button
            type="button"
            className="fe-view-all-btn"
            onClick={() => setShowAll((prev) => !prev)}
          >
            <ArrowUpRight size={14} /> {showAll ? "Show less" : "View all"}
          </button>
        </div>
      </div>

      <div className="fe-scroll-region">
        {adding && canManage && (
          <form className="fe-add-form" onSubmit={(e) => void handleCreate(e)}>
            <input
              required
              minLength={2}
              maxLength={120}
              placeholder="Event title (e.g. Tech Innovations Summit)"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
            <input
              maxLength={300}
              placeholder="Short description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
            <div className="fe-mini-field">
              <span>Event date</span>
              <CustomDatePicker
                value={eventDate}
                onChange={setEventDate}
                minDate={today}
                todayDate={today}
                align="right"
                compact
                required
                ariaLabel="Event date"
              />
            </div>
            <div className="fe-time-grid">
              <label className="fe-mini-field">
                <span>Start time</span>
                <input type="time" required value={startTime} onChange={(e) => setStartTime(e.target.value)} />
              </label>
              <label className="fe-mini-field">
                <span>End time</span>
                <input type="time" required value={endTime} onChange={(e) => setEndTime(e.target.value)} />
              </label>
            </div>
            <button type="submit" className="fe-submit-btn" disabled={saving}>
              {saving ? "Saving…" : "Save event"}
            </button>
          </form>
        )}

        {visibleEvents.length ? (
          <div className="fe-list">
            {visibleEvents.map((ev, index) => {
              const isFeatured = index === 0;
              const isToday = ev.eventDate === today;
              const startAtMs = ev.startAtUtc ? Date.parse(ev.startAtUtc) : NaN;
              const diffMs = Number.isFinite(startAtMs) ? startAtMs - Date.now() : NaN;
              const isStartingSoon = Number.isFinite(diffMs) && diffMs >= 0 && diffMs <= 5 * 60_000;
              return (
                <article key={ev.id} className={`fe-card ${isFeatured ? "is-featured" : ""}`}>
                  <div className="fe-card-top">
                    <div>
                      <h3>{ev.title}</h3>
                      {ev.description && <p>{ev.description}</p>}
                    </div>
                    <div className="fe-card-top-right">
                      {(isFeatured || isStartingSoon) && (
                        <span className={`fe-status-badge ${isStartingSoon ? "is-alarm" : ""}`}>
                          • {isStartingSoon ? "Starting soon" : isToday ? "Today" : "Upcoming"}
                        </span>
                      )}
                      {canManage && (
                        <button
                          type="button"
                          className="fe-delete-btn"
                          aria-label={`Remove ${ev.title}`}
                          onClick={() => void handleDelete(ev.id)}
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="fe-card-bottom">
                    <span className="fe-meta-pill">
                      <Clock3 size={14} /> {ev.startTime} - {ev.endTime}
                    </span>
                    <span className="fe-meta-pill">
                      <CalendarDays size={14} /> {formatEventDate(ev.eventDate)}
                    </span>
                    {avatarSample.length > 0 && (
                      <div className="fe-avatars" aria-hidden="true">
                        {avatarSample.map((p) => (
                          <UserAvatar key={p.id} user={{ name: p.name, photoUrl: p.photoUrl }} className="fe-avatar-img" />
                        ))}
                        {extraCount > 0 && <span className="fe-avatar-more">{extraCount}+</span>}
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <div className="fe-empty">
            <CalendarDays size={22} />
            <strong>No upcoming events scheduled</strong>
            <p>
              {canManage
                ? "Click Add event above to schedule company summits, team syncs, or workshops."
                : "Upcoming company events and team sessions will appear here."}
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
