import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  LineChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { CalendarDays, Search } from "lucide-react";
import type { Attendance, Dashboard } from "../../types";
import { api, durationLabel, formatTime } from "../../services/api";
import { CustomSelect } from "../../components/ui/CustomSelect";
import { LoadingState } from "../../components/ui/LoadingState";
import { UserAvatar } from "../../components/ui/UserAvatar";

type AnalyticsRange = "day" | "month" | "year";
type AnalyticsPerson = NonNullable<Dashboard["activePeople"]>[number];

type AnalyticsResponse = {
  range: AnalyticsRange;
  employeeId: number | null;
  teamId: number | null;
  today: string;
  data: Array<{ key: string; averageMinutes: number | null; records: number }>;
};

function labelFor(key: string, range: AnalyticsRange) {
  if (range === "year") return key;
  if (range === "month") {
    const [year, month] = key.split("-").map(Number);
    return new Intl.DateTimeFormat("en", { month: "short", year: "2-digit", timeZone: "UTC" })
      .format(new Date(Date.UTC(year, month - 1, 1)));
  }
  return new Intl.DateTimeFormat("en", { day: "numeric", month: "short", timeZone: "UTC" })
    .format(new Date(`${key}T00:00:00Z`));
}

function dateOffset(date: string, offset: number) {
  const result = new Date(`${date}T00:00:00Z`);
  result.setUTCDate(result.getUTCDate() + offset);
  return result.toISOString().slice(0, 10);
}

function employeeNameLines(name: string) {
  const characters = Array.from(name.replace(/\s+/g, " ").trim());
  const lines: string[] = [];
  for (let index = 0; index < characters.length; index += 12) {
    lines.push(characters.slice(index, index + 12).join(""));
  }
  return lines.length ? lines : [""];
}

function EmployeeNameTick({
  x = 0,
  y = 0,
  payload,
}: {
  x?: number;
  y?: number;
  payload?: { value?: string | number };
}) {
  return (
    <text x={x} y={y + 8} textAnchor="middle" fill="#64748b" fontSize={9} fontWeight={600}>
      {employeeNameLines(String(payload?.value ?? "")).map((line, index) => (
        <tspan key={`${index}-${line}`} x={x} dy={index === 0 ? 0 : 11}>{line}</tspan>
      ))}
    </text>
  );
}

function periodBounds(range: AnalyticsRange, date: string) {
  if (range === "year") {
    const year = date.slice(0, 4);
    return { start: `${year}-01-01`, end: `${year}-12-31` };
  }
  if (range === "month") {
    const month = date.slice(0, 7);
    const [year, monthNumber] = month.split("-").map(Number);
    const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
    return { start: `${month}-01`, end: `${month}-${String(lastDay).padStart(2, "0")}` };
  }
  return { start: date, end: date };
}

function workMinutesFor(record: Attendance, now: number) {
  if (record.workedMinutes !== null && record.workedMinutes !== undefined) return record.workedMinutes;
  if (record.checkOut || !record.checkIn) return 0;
  return Math.max(0, Math.floor((now - Date.parse(record.checkIn)) / 60000) - (record.breakMinutes ?? 0));
}

function DailyWorkAnalytics({
  people,
  today,
  timezone,
}: {
  people: AnalyticsPerson[];
  today: string;
  timezone?: string;
}) {
  const [range, setRange] = useState<AnalyticsRange>("day");
  const [selectedDate, setSelectedDate] = useState(today || new Date().toISOString().slice(0, 10));
  const [selectedTeamId, setSelectedTeamId] = useState<number | null>(null);
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [attendance, setAttendance] = useState<Attendance[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    if (today) setSelectedDate((current) => current || today);
  }, [today]);

  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(interval);
  }, []);

  const loadAttendance = useCallback(async () => {
    if (!selectedDate) return;
    setLoading(true);
    setError("");
    try {
      const months = new Set<string>();
      if (range === "year") {
        for (let month = 1; month <= 12; month += 1) {
          months.add(`${selectedDate.slice(0, 4)}-${String(month).padStart(2, "0")}`);
        }
      } else {
        months.add(selectedDate.slice(0, 7));
      }
      const dayOfWeek = new Date(`${selectedDate}T00:00:00Z`).getUTCDay();
      const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
      for (let day = 0; day < 5; day += 1) {
        months.add(dateOffset(selectedDate, mondayOffset + day).slice(0, 7));
      }
      const records = await Promise.all(
        [...months].map((month) => api<Attendance[]>(`/api/attendance?month=${month}`)),
      );
      setAttendance(records.flat());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Employee work analytics could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [range, selectedDate]);

  useEffect(() => {
    void loadAttendance();
  }, [loadAttendance]);

  const teamOptions = useMemo(() => {
    const teams = new Map<number, string>();
    for (const person of people) {
      if (person.teamId && person.team) teams.set(person.teamId, person.team);
    }
    return [...teams.entries()]
      .map(([id, name]) => ({ id, name }))
      .sort((left, right) => left.name.localeCompare(right.name));
  }, [people]);

  const filteredPeople = useMemo(() => people.filter((person) => {
    const matchesTeam = !selectedTeamId || person.teamId === selectedTeamId;
    const term = search.trim().toLowerCase();
    const matchesSearch = !term || `${person.name} ${person.employeeId} ${person.position ?? ""}`
      .toLowerCase()
      .includes(term);
    return matchesTeam && matchesSearch;
  }), [people, search, selectedTeamId]);

  const { start, end } = periodBounds(range, selectedDate);
  const periodAttendance = attendance.filter((record) => record.date >= start && record.date <= end);
  const employeeChartData = filteredPeople.map((person) => {
    const records = periodAttendance.filter((record) => record.employeeRowId === person.id);
    const totalMinutes = records.reduce((sum, record) => sum + workMinutesFor(record, now), 0);
    return {
      ...person,
      averageHours: records.length ? totalMinutes / records.length / 60 : 0,
      recordCount: records.length,
    };
  });
  const maxEmployeeNameLines = employeeChartData.reduce(
    (max, person) => Math.max(max, employeeNameLines(person.name).length),
    1,
  );
  const selectedPerson = filteredPeople.find((person) => person.id === selectedEmployeeId) ?? filteredPeople[0] ?? null;
  const selectedDayRecord = selectedPerson
    ? attendance.find((record) => record.employeeRowId === selectedPerson.id && record.date === selectedDate) ?? null
    : null;
  const selectedMinutes = selectedDayRecord ? workMinutesFor(selectedDayRecord, now) : 0;
  const dayOfWeek = new Date(`${selectedDate}T00:00:00Z`).getUTCDay();
  const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  const weeklyData = selectedPerson
    ? Array.from({ length: 5 }, (_, index) => {
      const date = dateOffset(selectedDate, mondayOffset + index);
      const record = attendance.find((item) => item.employeeRowId === selectedPerson.id && item.date === date);
      return {
        label: new Intl.DateTimeFormat("en", { weekday: "short", timeZone: "UTC" })
          .format(new Date(`${date}T00:00:00Z`)),
        hours: record ? Math.round((workMinutesFor(record, now) / 60) * 10) / 10 : 0,
      };
    })
    : [];

  function changePeriodDate(value: string) {
    if (!value) return;
    setSelectedDate(range === "day" ? value : range === "month" ? `${value}-01` : `${value}-01-01`);
  }

  return (
    <section className="panel attendance-analytics-panel daily-work-wave-panel employee-work-analytics">
      <div className="attendance-analytics-heading">
        <div>
          <p className="eyebrow">DAY-TO-DAY WORK</p>
          <h2>Employee Work Analytics</h2>
          <p>Track and compare employee work hours at a glance.</p>
        </div>
        <div className="employee-work-analytics-controls">
          <label className="employee-work-search">
            <Search size={16} aria-hidden="true" />
            <input
              type="search"
              aria-label="Search employees"
              placeholder="Search employees…"
              value={search}
              onChange={(event) => setSearch(event.currentTarget.value)}
            />
          </label>
          {teamOptions.length > 0 && (
            <CustomSelect
              ariaLabel="Team for employee work analytics"
              searchable={false}
              value={selectedTeamId ? String(selectedTeamId) : ""}
              onChange={(value) => setSelectedTeamId(value ? Number(value) : null)}
              placeholder="All teams"
              options={[
                { value: "", label: "All teams" },
                ...teamOptions.map((team) => ({ value: String(team.id), label: team.name })),
              ]}
            />
          )}
          <div className="analytics-range-tabs" aria-label="Work analytics period">
            {(["day", "month", "year"] as AnalyticsRange[]).map((option) => (
              <button
                type="button"
                key={option}
                className={range === option ? "analytics-range-active" : ""}
                onClick={() => setRange(option)}
              >
                {option === "day" ? "Daily" : option === "month" ? "Monthly" : "Yearly"}
              </button>
            ))}
          </div>
          <label className="employee-work-date">
            <CalendarDays size={16} aria-hidden="true" />
            <input
              type={range === "day" ? "date" : range === "month" ? "month" : "number"}
              aria-label="Work analytics date"
              min={range === "year" ? "2000" : undefined}
              max={range === "year" ? today.slice(0, 4) : undefined}
              value={range === "day" ? selectedDate : range === "month" ? selectedDate.slice(0, 7) : selectedDate.slice(0, 4)}
              onChange={(event) => changePeriodDate(event.currentTarget.value)}
            />
          </label>
        </div>
      </div>

      {filteredPeople.length > 0 && (
        <div className="employee-work-people" aria-label="Select employee">
          {filteredPeople.map((person) => (
            <button
              type="button"
              key={person.id}
              className={`employee-work-person ${selectedPerson?.id === person.id ? "is-selected" : ""}`}
              onClick={() => setSelectedEmployeeId(person.id)}
              aria-pressed={selectedPerson?.id === person.id}
            >
              <UserAvatar user={{ name: person.name, photoUrl: person.photoUrl }} className="employee-work-avatar" />
              <strong>{person.name}</strong>
            </button>
          ))}
        </div>
      )}

      {loading ? <LoadingState /> : error ? (
        <div className="form-error-banner" role="alert">{error}</div>
      ) : (
        <>
          {employeeChartData.some((person) => person.recordCount > 0) ? (
            <div className="employee-work-chart-scroll">
              <div className="employee-work-chart" style={{ minWidth: `${Math.max(600, employeeChartData.length * 90)}px` }}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={employeeChartData} margin={{ top: 16, right: 12, left: 0, bottom: 8 }}>
                    <CartesianGrid vertical={false} stroke="#e8edf4" />
                    <XAxis
                      dataKey="name"
                      axisLine={false}
                      tickLine={false}
                      interval={0}
                      height={maxEmployeeNameLines * 12 + 8}
                      tick={<EmployeeNameTick />}
                    />
                    <YAxis axisLine={false} tickLine={false} domain={[0, 12]} tick={{ fill: "#64748b", fontSize: 11 }} tickFormatter={(value) => `${value}h`} />
                    <Tooltip formatter={(value) => [`${Number(value).toFixed(1)} hours`, "Average hours"]} />
                    <Bar dataKey="averageHours" radius={[5, 5, 0, 0]} maxBarSize={44}>
                      {employeeChartData.map((person) => (
                        <Cell fill={selectedPerson?.id === person.id ? "#1769d2" : "#438fe8"} key={person.id} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          ) : (
            <div className="attendance-analytics-empty">
              No attendance records are available for this period.
            </div>
          )}

          <div className="employee-work-detail-grid">
            <section className="employee-work-detail-card">
              {selectedPerson ? (
                <>
                  <div className="employee-work-selected-person">
                    <UserAvatar user={{ name: selectedPerson.name, photoUrl: selectedPerson.photoUrl }} className="employee-work-detail-avatar" />
                    <div><h3>{selectedPerson.name}</h3><span>{selectedPerson.position || "Position not assigned"}</span><small>{selectedPerson.employeeId}</small></div>
                  </div>
                  <div className="employee-work-report">
                    <h3>Daily Work Report · {labelFor(selectedDate, "day")}</h3>
                    {selectedDayRecord ? (
                      <dl>
                        <div><dt>Check-in</dt><dd>{formatTime(selectedDayRecord.checkIn, timezone)}</dd></div>
                        <div><dt>Break duration</dt><dd>{selectedDayRecord.breakMinutes ?? 0}m</dd></div>
                        <div><dt>Check-out</dt><dd>{selectedDayRecord.checkOut ? formatTime(selectedDayRecord.checkOut, timezone) : "Not checked out"}</dd></div>
                        <div className="employee-work-total"><dt>Total work hours</dt><dd>{durationLabel(selectedMinutes)}</dd></div>
                      </dl>
                    ) : (
                      <p>No attendance record for this employee on the selected date.</p>
                    )}
                  </div>
                </>
              ) : (
                <p>No employees match this search.</p>
              )}
            </section>
            <section className="employee-work-week-card">
              <h3>Weekly Summary</h3>
              {selectedPerson && weeklyData.some((entry) => entry.hours > 0) ? (
                <div className="employee-work-week-chart">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={weeklyData} margin={{ top: 12, right: 8, left: -24, bottom: 0 }}>
                      <CartesianGrid vertical={false} stroke="#e8edf4" />
                      <XAxis dataKey="label" axisLine={false} tickLine={false} tick={{ fill: "#64748b", fontSize: 10 }} />
                      <YAxis hide domain={[0, 12]} />
                      <Tooltip formatter={(value) => [`${value} hours`, "Worked"]} />
                      <Line type="monotone" dataKey="hours" stroke="#1b73dc" strokeWidth={3} dot={{ r: 3, fill: "#1b73dc" }} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <p>No weekly attendance records for this employee.</p>
              )}
            </section>
          </div>
        </>
      )}
    </section>
  );
}

export function AttendanceAnalyticsChart({
  people,
  mode = "attendance",
  today = "",
  timezone,
}: {
  people: NonNullable<Dashboard["activePeople"]>;
  mode?: "attendance" | "daily-work";
  today?: string;
  timezone?: string;
}) {
  const isDailyWork = mode === "daily-work";
  const [range, setRange] = useState<AnalyticsRange>("day");
  const [selectedTeamId, setSelectedTeamId] = useState<number | null>(null);
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<number | null>(null);
  const [analytics, setAnalytics] = useState<AnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ range });
      if (selectedTeamId) params.set("teamId", String(selectedTeamId));
      if (selectedEmployeeId) params.set("employeeId", String(selectedEmployeeId));
      const response = await api<AnalyticsResponse>(`/api/attendance/analytics?${params.toString()}`);
      setAnalytics(response);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Attendance analytics could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [range, selectedTeamId, selectedEmployeeId]);

  useEffect(() => {
    if (!isDailyWork) void load();
  }, [isDailyWork, load]);

  const chartData = useMemo(() => (analytics?.data ?? []).map((item) => ({
    label: labelFor(item.key, range),
    averageHours: item.averageMinutes === null ? 0 : Math.round((item.averageMinutes / 60) * 10) / 10,
    records: item.records,
  })), [analytics?.data, range]);

  const selectedPerson = people.find((person) => person.id === selectedEmployeeId);
  const selectedTeam = people.find((person) => person.teamId === selectedTeamId)?.team;
  const teamOptions = useMemo(() => {
    const teams = new Map<number, string>();
    for (const person of people) {
      if (person.teamId && person.team) teams.set(person.teamId, person.team);
    }
    return [...teams.entries()].map(([id, name]) => ({ id, name })).sort((left, right) =>
      left.name.localeCompare(right.name),
    );
  }, [people]);
  const employeeOptions = useMemo(
    () => selectedTeamId
      ? people.filter((person) => person.teamId === selectedTeamId)
      : people,
    [people, selectedTeamId],
  );
  const hasData = chartData.some((item) => item.records > 0);
  const defaultTitle = isDailyWork ? "Daily work activity" : "All employees · attendance average";

  function changeTeam(value: string) {
    setSelectedTeamId(value ? Number(value) : null);
    setSelectedEmployeeId(null);
  }

  if (isDailyWork) return (
    <DailyWorkAnalytics people={people} today={today || analytics?.today || ""} timezone={timezone} />
  );

  return (
    <section className={`panel attendance-analytics-panel ${isDailyWork ? "daily-work-wave-panel" : ""}`}>
      <div className="attendance-analytics-heading">
        <div>
          <p className="eyebrow">{isDailyWork ? "DAY-TO-DAY WORK" : "ATTENDANCE ANALYTICS"}</p>
          <h2>
            {selectedPerson
              ? `${selectedPerson.name} · ${isDailyWork ? "daily work" : "attendance"}`
              : selectedTeam
              ? `${selectedTeam} · team ${isDailyWork ? "work" : "attendance"}`
              : defaultTitle}
          </h2>
          <p>
            {isDailyWork
              ? "Average recorded work hours by day, month, or year."
              : "Average recorded work hours across the selected team or employee."}
          </p>
        </div>
        <div className="attendance-analytics-controls">
          <CustomSelect
            ariaLabel="Team for attendance analytics"
            searchable={false}
            value={selectedTeamId ? String(selectedTeamId) : ""}
            onChange={changeTeam}
            placeholder="All teams"
            options={[
              { value: "", label: "All teams" },
              ...teamOptions.map((team) => ({ value: String(team.id), label: team.name })),
            ]}
          />
          <CustomSelect
            ariaLabel="Employee for attendance analytics"
            searchable
            searchPlaceholder="Filter staff..."
            value={selectedEmployeeId ? String(selectedEmployeeId) : ""}
            onChange={(next) => setSelectedEmployeeId(next ? Number(next) : null)}
            placeholder="All employees"
            options={[
              { value: "", label: "All employees" },
              ...employeeOptions.map((person) => ({
                value: String(person.id),
                label: person.name,
                hint: person.position || undefined,
              })),
            ]}
          />
          <div className="analytics-range-tabs" aria-label="Attendance analytics period">
            {(["day", "month", "year"] as AnalyticsRange[]).map((option) => (
              <button
                type="button"
                key={option}
                className={range === option ? "analytics-range-active" : ""}
                onClick={() => setRange(option)}
              >
                {option === "day" ? "Daily" : option === "month" ? "Monthly" : "Yearly"}
              </button>
            ))}
          </div>
        </div>
      </div>

      {loading ? <LoadingState /> : error ? (
        <div className="form-error-banner" role="alert">{error}</div>
      ) : hasData ? (
        <div className="attendance-analytics-chart">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={chartData} margin={{ top: 12, right: 12, left: -18, bottom: 4 }}>
              <defs>
                <linearGradient id="attendanceArea" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#3c82e8" stopOpacity={0.34} />
                  <stop offset="100%" stopColor="#3c82e8" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} stroke="#e8edf4" />
              <XAxis
                dataKey="label"
                axisLine={false}
                tickLine={false}
                tick={{ fill: "#7b8899", fontSize: 11, fontWeight: 600 }}
                minTickGap={18}
              />
              <YAxis
                axisLine={false}
                tickLine={false}
                tick={{ fill: "#7b8899", fontSize: 11, fontWeight: 600 }}
                domain={[0, 12]}
                tickFormatter={(value) => `${value}h`}
              />
              <Tooltip
                cursor={{ stroke: "#b9c7d8", strokeDasharray: "4 4" }}
                formatter={(value) => [`${value} hours`, isDailyWork ? "Average work hours" : "Average attendance"]}
                labelFormatter={(label) => String(label)}
              />
              <Area
                type="monotone"
                dataKey="averageHours"
                stroke="none"
                fill="url(#attendanceArea)"
                isAnimationActive
              />
              {isDailyWork && (
                <Bar
                  dataKey="averageHours"
                  fill="#8bbaf5"
                  maxBarSize={16}
                  radius={[4, 4, 0, 0]}
                  isAnimationActive
                />
              )}
              <Line
                type="monotone"
                dataKey="averageHours"
                stroke="#346fd1"
                strokeWidth={3}
                dot={{ r: 2.5, fill: "#fff", stroke: "#346fd1", strokeWidth: 2 }}
                activeDot={{ r: 5, fill: "#346fd1", stroke: "#fff", strokeWidth: 2 }}
                isAnimationActive
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="attendance-analytics-empty">
          {isDailyWork ? "No day-to-day work records are available for this view." : "No attendance records are available for this view."}
        </div>
      )}
    </section>
  );
}
