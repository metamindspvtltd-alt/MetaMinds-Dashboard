import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Area,
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { Dashboard } from "../../types";
import { api } from "../../services/api";
import { CustomSelect } from "../../components/ui/CustomSelect";
import { LoadingState } from "../../components/ui/LoadingState";

type AnalyticsRange = "day" | "month" | "year";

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

export function AttendanceAnalyticsChart({
  people,
  mode = "attendance",
}: {
  people: NonNullable<Dashboard["activePeople"]>;
  mode?: "attendance" | "daily-work";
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
    void load();
  }, [load]);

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
