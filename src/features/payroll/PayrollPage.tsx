import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  BadgeIndianRupee,
  CalendarDays,
  CheckCircle2,
  Download,
  FileText,
  PencilLine,
  Printer,
  Search,
  Send,
  SlidersHorizontal,
  Users,
  Wallet,
  X,
} from "lucide-react";
import type { NotifyFn } from "../../types";
import { api, shortEmployeeId } from "../../services/api";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { LoadingState } from "../../components/ui/LoadingState";
import { PageHeader } from "../../components/ui/PageHeader";
import { UserAvatar } from "../../components/ui/UserAvatar";

type PayrollItem = {
  employeeId: number;
  code: string;
  name: string;
  position?: string | null;
  employmentType: string;
  department: string;
  photoUrl?: string | null;
  email: string;
  salaryConfigured: boolean;
  basic: number;
  hra: number;
  special: number;
  gross: number;
  bonus: number;
  otherDeduction: number;
  pfEnabled: boolean;
  ptEnabled: boolean;
  tdsPercent: number;
  notes: string;
  adjustmentNote: string;
  totalWorkingDays: number;
  elapsedWorkingDays: number;
  presentDays: number;
  paidLeaveDays: number;
  halfPayLeaveDays: number;
  payableDays: number;
  unpaidDays: number;
  totalWorkedMinutes: number;
  leaveDeduction: number;
  pf: number;
  pt: number;
  tds: number;
  totalDeductions: number;
  net: number;
};

type PayrollResponse = {
  period: string;
  totalWorkingDays: number;
  elapsedWorkingDays: number;
  items: PayrollItem[];
  run: {
    id: number;
    period: string;
    status: "draft" | "finalized";
    finalizedAt?: string | null;
  } | null;
  stats: {
    totalGross: number;
    totalBonus: number;
    totalDeductions: number;
    totalNet: number;
    totalEmployees: number;
    configuredCount: number;
  };
  historicalRuns: Array<{
    id: number;
    period: string;
    status: "draft" | "finalized";
    finalizedAt?: string | null;
  }>;
};

function formatInr(amount: number): string {
  return `₹${Math.round(amount).toLocaleString("en-IN")}`;
}

function buildRecentPeriods(basePeriod: string): string[] {
  const [y, m] = basePeriod.split("-").map(Number);
  if (!y || !m) return [basePeriod];
  const out: string[] = [];
  for (let offset = 0; offset < 12; offset += 1) {
    const dt = new Date(Date.UTC(y, m - 1 - offset, 1));
    out.push(dt.toISOString().slice(0, 7));
  }
  return out;
}

function periodLabel(period: string): string {
  const [y, m] = period.split("-").map(Number);
  if (!y || !m) return period;
  return new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(Date.UTC(y, m - 1, 1)),
  );
}

export function PayrollPage({ notify }: { notify: NotifyFn }) {
  const [period, setPeriod] = useState<string>(() => new Date().toISOString().slice(0, 7));
  const [data, setData] = useState<PayrollResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState(false);
  const [search, setSearch] = useState("");
  const [configFilter, setConfigFilter] = useState<"all" | "configured" | "unconfigured">("all");

  const [editingSalaryFor, setEditingSalaryFor] = useState<PayrollItem | null>(null);
  const [salaryGrossInput, setSalaryGrossInput] = useState("");
  const [customSplit, setCustomSplit] = useState(false);
  const [basicInput, setBasicInput] = useState("");
  const [hraInput, setHraInput] = useState("");
  const [specialInput, setSpecialInput] = useState("");
  const [pfEnabled, setPfEnabled] = useState(false);
  const [ptEnabled, setPtEnabled] = useState(false);
  const [tdsInput, setTdsInput] = useState("0");
  const [salaryNotes, setSalaryNotes] = useState("");
  const [savingSalary, setSavingSalary] = useState(false);

  const [editingAdjFor, setEditingAdjFor] = useState<PayrollItem | null>(null);
  const [bonusInput, setBonusInput] = useState("0");
  const [deductionInput, setDeductionInput] = useState("0");
  const [adjNote, setAdjNote] = useState("");
  const [savingAdj, setSavingAdj] = useState(false);

  const [payslipItem, setPayslipItem] = useState<PayrollItem | null>(null);

  const loadPayroll = useCallback(async (targetPeriod: string, silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await api<PayrollResponse>(`/api/payroll?period=${encodeURIComponent(targetPeriod)}`);
      setData(res);
      if (res.period && res.period !== targetPeriod && !targetPeriod) {
        setPeriod(res.period);
      }
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not load payroll data.", "error");
    } finally {
      if (!silent) setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadPayroll(period, false);
    const onRealtime = () => void loadPayroll(period, true);
    window.addEventListener("metaminds:realtime-update", onRealtime);
    return () => window.removeEventListener("metaminds:realtime-update", onRealtime);
  }, [loadPayroll, period]);

  const periodOptions = useMemo(
    () => buildRecentPeriods(new Date().toISOString().slice(0, 7)),
    [],
  );

  const filteredItems = useMemo(() => {
    const items = data?.items ?? [];
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (configFilter === "configured" && !item.salaryConfigured) return false;
      if (configFilter === "unconfigured" && item.salaryConfigured) return false;
      if (!q) return true;
      return `${item.name} ${item.code} ${item.department} ${item.position || ""}`.toLowerCase().includes(q);
    });
  }, [data?.items, search, configFilter]);

  function openSalaryEditor(item: PayrollItem) {
    setEditingSalaryFor(item);
    setSalaryGrossInput(item.gross > 0 ? String(item.gross) : "");
    setCustomSplit(false);
    setBasicInput(item.basic > 0 ? String(item.basic) : "");
    setHraInput(item.hra > 0 ? String(item.hra) : "");
    setSpecialInput(item.special > 0 ? String(item.special) : "");
    setPfEnabled(item.pfEnabled);
    setPtEnabled(item.ptEnabled);
    setTdsInput(String(item.tdsPercent || 0));
    setSalaryNotes(item.notes || "");
  }

  function handleGrossChange(nextGross: string) {
    setSalaryGrossInput(nextGross);
    const numeric = Number(nextGross);
    if (!customSplit && Number.isFinite(numeric) && numeric >= 0) {
      const b = Math.round(numeric * 0.5);
      const h = Math.round(numeric * 0.3);
      const s = Math.max(0, Math.round(numeric) - b - h);
      setBasicInput(String(b));
      setHraInput(String(h));
      setSpecialInput(String(s));
    }
  }

  async function saveSalary(event: FormEvent) {
    event.preventDefault();
    if (!editingSalaryFor || savingSalary) return;
    const gross = Number(salaryGrossInput || 0);
    if (!Number.isFinite(gross) || gross < 0) {
      notify("Enter a valid monthly salary amount.", "error");
      return;
    }
    setSavingSalary(true);
    try {
      await api("/api/payroll/salaries", {
        method: "POST",
        body: JSON.stringify({
          employeeId: editingSalaryFor.employeeId,
          monthlyGross: gross,
          ...(customSplit
            ? {
                basicAmount: Number(basicInput || 0),
                hraAmount: Number(hraInput || 0),
                specialAmount: Number(specialInput || 0),
              }
            : {}),
          pfEnabled,
          ptEnabled,
          tdsPercent: Number(tdsInput || 0),
          notes: salaryNotes,
        }),
      });
      notify(`Salary updated for ${editingSalaryFor.name}.`);
      setEditingSalaryFor(null);
      await loadPayroll(period, true);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not save employee salary.", "error");
    } finally {
      setSavingSalary(false);
    }
  }

  function openAdjustmentEditor(item: PayrollItem) {
    setEditingAdjFor(item);
    setBonusInput(String(item.bonus || 0));
    setDeductionInput(String(item.otherDeduction || 0));
    setAdjNote(item.adjustmentNote || "");
  }

  async function saveAdjustment(event: FormEvent) {
    event.preventDefault();
    if (!editingAdjFor || savingAdj) return;
    setSavingAdj(true);
    try {
      await api("/api/payroll/adjustments", {
        method: "POST",
        body: JSON.stringify({
          period,
          employeeId: editingAdjFor.employeeId,
          bonusAmount: Number(bonusInput || 0),
          otherDeduction: Number(deductionInput || 0),
          note: adjNote,
        }),
      });
      notify(`Saved monthly adjustments for ${editingAdjFor.name}.`);
      setEditingAdjFor(null);
      await loadPayroll(period, true);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not save adjustment.", "error");
    } finally {
      setSavingAdj(false);
    }
  }

  async function runPayrollAction(endpoint: "/api/payroll/runs/generate" | "/api/payroll/runs/disburse") {
    if (busyAction) return;
    setBusyAction(true);
    try {
      await api(endpoint, { method: "POST", body: JSON.stringify({ period }) });
      notify(
        endpoint.endsWith("disburse")
          ? `Payroll finalized and payslips issued for ${periodLabel(period)}.`
          : `Draft payroll snapshot prepared for ${periodLabel(period)}.`,
      );
      await loadPayroll(period, true);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Payroll action could not be completed.", "error");
    } finally {
      setBusyAction(false);
    }
  }

  function exportPayrollCsv() {
    if (!data?.items.length) return;
    const esc = (v: string | number | null | undefined) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const header = [
      "Period", "Employee ID", "Name", "Department", "Position",
      "Monthly Gross", "Basic", "HRA", "Special Allowance", "Bonus",
      "Present Days", "Working Days", "Unpaid Days",
      "Leave Deduction", "PF", "Professional Tax", "TDS", "Other Deduction",
      "Total Deductions", "Net Payable",
    ];
    const rows = data.items.map((item) => [
      data.period, item.code, item.name, item.department, item.position || "",
      item.gross, item.basic, item.hra, item.special, item.bonus,
      item.presentDays, item.totalWorkingDays, item.unpaidDays,
      item.leaveDeduction, item.pf, item.pt, item.tds, item.otherDeduction,
      item.totalDeductions, item.net,
    ]);
    const csv = [header, ...rows].map((row) => row.map(esc).join(",")).join("\r\n");
    const blob = new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `metaminds-payroll-${data.period}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="page-content payroll-page">
      <PageHeader
        title="Payroll & Compensation"
        subtitle="Set employee monthly salaries, review live attendance deductions and bonuses, and issue monthly payslips."
        action={
          <div className="payroll-actions-wrap">
            <div className="payroll-period-selector">
              <CalendarDays size={16} aria-hidden="true" />
              <select
                aria-label="Select payroll month"
                value={period}
                onChange={(e) => setPeriod(e.target.value)}
              >
                {periodOptions.map((opt) => (
                  <option key={opt} value={opt}>{periodLabel(opt)}</option>
                ))}
              </select>
            </div>
            {data?.run?.status === "finalized" ? (
              <span className="badge-paid">
                <CheckCircle2 size={14} /> Finalized
              </span>
            ) : data?.run?.status === "draft" ? (
              <span className="badge-draft">Draft saved</span>
            ) : null}
          </div>
        }
      />

      <div className="stats-grid">
        <article className="stat-card">
          <div className="stat-top">
            <span>Gross monthly payroll</span>
            <span className="stat-icon tone-blue"><BadgeIndianRupee size={20} /></span>
          </div>
          <strong>{formatInr(data?.stats.totalGross ?? 0)}</strong>
          <p>{data?.stats.configuredCount ?? 0} of {data?.stats.totalEmployees ?? 0} salaries set</p>
        </article>

        <article className="stat-card">
          <div className="stat-top">
            <span>Net payable</span>
            <span className="stat-icon tone-green"><Wallet size={20} /></span>
          </div>
          <strong>{formatInr(data?.stats.totalNet ?? 0)}</strong>
          <p>{data?.totalWorkingDays ?? 0} working days in {periodLabel(period)}</p>
        </article>

        <article className="stat-card">
          <div className="stat-top">
            <span>Total deductions</span>
            <span className="stat-icon tone-amber"><SlidersHorizontal size={20} /></span>
          </div>
          <strong>{formatInr(data?.stats.totalDeductions ?? 0)}</strong>
          <p>Attendance, tax &amp; custom deductions</p>
        </article>

        <article className="stat-card">
          <div className="stat-top">
            <span>Monthly bonuses</span>
            <span className="stat-icon tone-purple"><Users size={20} /></span>
          </div>
          <strong>{formatInr(data?.stats.totalBonus ?? 0)}</strong>
          <p>Incentives added for this period</p>
        </article>
      </div>

      <section className="panel payroll-controls-panel">
        <div className="payroll-filter-left">
          <label className="tw-task-search">
            <Search size={14} />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search employee name, ID, or dept..."
              aria-label="Search payroll employees"
            />
          </label>
          <div className="payroll-filter-pills" role="group" aria-label="Filter by salary setup">
            {(
              [
                { id: "all", label: "All staff" },
                { id: "configured", label: "Salary set" },
                { id: "unconfigured", label: "Needs salary" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                className={`payroll-filter-pill ${configFilter === tab.id ? "is-active" : ""}`}
                onClick={() => setConfigFilter(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="payroll-run-buttons">
          <Button type="button" variant="secondary" disabled={!data?.items.length} onClick={exportPayrollCsv}>
            <Download size={15} /> Export CSV
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={busyAction || !data?.stats.configuredCount}
            onClick={() => void runPayrollAction("/api/payroll/runs/generate")}
          >
            <FileText size={15} /> Save Draft
          </Button>
          <Button
            type="button"
            disabled={busyAction || !data?.stats.configuredCount}
            onClick={() => void runPayrollAction("/api/payroll/runs/disburse")}
          >
            <Send size={15} /> {data?.run?.status === "finalized" ? "Re-issue Payslips" : "Approve & Disburse"}
          </Button>
        </div>
      </section>

      <section className="panel table-panel">
        {loading ? (
          <LoadingState />
        ) : filteredItems.length ? (
          <div className="table-scroll">
            <table className="payroll-table">
              <thead>
                <tr>
                  <th>Employee</th>
                  <th>Attendance</th>
                  <th>Monthly Salary</th>
                  <th>Bonus</th>
                  <th>Deductions</th>
                  <th>Net Pay</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredItems.map((item) => {
                  const shortId = shortEmployeeId(item.code);
                  return (
                    <tr key={item.employeeId}>
                      <td>
                        <div className="employee-cell-meta">
                          <UserAvatar user={{ name: item.name, photoUrl: item.photoUrl }} className="table-avatar" />
                          <div className="payroll-emp-copy">
                            <strong>{item.name}</strong>
                            <small>
                              {shortId} · {item.position || item.department}
                            </small>
                          </div>
                        </div>
                      </td>
                      <td>
                        <div className="payroll-att-copy">
                          <strong>{item.presentDays} / {item.totalWorkingDays} days</strong>
                          <small>
                            {item.paidLeaveDays > 0 ? `${item.paidLeaveDays} paid leave · ` : ""}
                            {item.unpaidDays > 0 ? `${item.unpaidDays} absent` : "On track"}
                          </small>
                        </div>
                      </td>
                      <td>
                        {item.salaryConfigured ? (
                          <div className="payroll-money-cell">
                            <strong>{formatInr(item.gross)}</strong>
                            <small>B: {formatInr(item.basic)} · H: {formatInr(item.hra)}</small>
                          </div>
                        ) : (
                          <span className="payroll-unset-pill">Not configured</span>
                        )}
                      </td>
                      <td>
                        <span className={item.bonus > 0 ? "payroll-bonus-text" : "muted-cell"}>
                          {item.bonus > 0 ? `+${formatInr(item.bonus)}` : "—"}
                        </span>
                      </td>
                      <td>
                        <div className="payroll-money-cell">
                          <strong>{formatInr(item.totalDeductions)}</strong>
                          <small>
                            {item.totalDeductions > 0
                              ? [
                                  item.leaveDeduction > 0 ? `LOP ${formatInr(item.leaveDeduction)}` : "",
                                  item.pf > 0 ? `PF ${formatInr(item.pf)}` : "",
                                  item.tds > 0 ? `TDS ${formatInr(item.tds)}` : "",
                                  item.otherDeduction > 0 ? `Other ${formatInr(item.otherDeduction)}` : "",
                                ].filter(Boolean).join(" · ") || "PT ₹200"
                              : "None"}
                          </small>
                        </div>
                      </td>
                      <td>
                        <strong className="payroll-net-amount">
                          {item.salaryConfigured ? formatInr(item.net) : "—"}
                        </strong>
                      </td>
                      <td>
                        <div className="payroll-row-actions">
                          <button
                            type="button"
                            className="payroll-action-btn is-primary"
                            onClick={() => openSalaryEditor(item)}
                          >
                            <PencilLine size={13} />
                            {item.salaryConfigured ? "Edit salary" : "Set salary"}
                          </button>
                          <button
                            type="button"
                            className="payroll-action-btn"
                            title="Add monthly bonus or deduction"
                            onClick={() => openAdjustmentEditor(item)}
                          >
                            Adjust
                          </button>
                          {item.salaryConfigured && (
                            <button
                              type="button"
                              className="payroll-action-btn"
                              onClick={() => setPayslipItem(item)}
                            >
                              Payslip
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            title="No employees match this payroll view"
            detail="Adjust your search or add active employees before configuring monthly salaries."
            icon={<Wallet size={22} />}
          />
        )}
      </section>

      {editingSalaryFor && (
        <div
          className="modal-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget && !savingSalary) setEditingSalaryFor(null);
          }}
        >
          <div className="modal-dialog payroll-edit-modal" role="dialog" aria-modal="true" aria-labelledby="salary-modal-title">
            <div className="modal-header">
              <div>
                <h2 id="salary-modal-title">Set Employee Salary</h2>
                <p>{editingSalaryFor.name} ({editingSalaryFor.code})</p>
              </div>
              <button
                type="button"
                className="checkout-close-btn"
                aria-label="Close salary editor"
                disabled={savingSalary}
                onClick={() => setEditingSalaryFor(null)}
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={saveSalary} className="payroll-modal-form">
              <label>
                <span>Monthly Gross Salary (₹ INR) *</span>
                <input
                  required
                  type="number"
                  min={0}
                  max={10000000}
                  step={1}
                  value={salaryGrossInput}
                  onChange={(e) => handleGrossChange(e.target.value)}
                  placeholder="e.g. 60000"
                />
              </label>

              <label className="payroll-check-inline">
                <input
                  type="checkbox"
                  checked={customSplit}
                  onChange={(e) => setCustomSplit(e.target.checked)}
                />
                <span>Customize Basic / HRA / Special allowance split</span>
              </label>

              <div className="payroll-split-grid">
                <label>
                  <span>Basic (₹)</span>
                  <input
                    type="number"
                    min={0}
                    disabled={!customSplit}
                    value={basicInput}
                    onChange={(e) => setBasicInput(e.target.value)}
                  />
                </label>
                <label>
                  <span>HRA (₹)</span>
                  <input
                    type="number"
                    min={0}
                    disabled={!customSplit}
                    value={hraInput}
                    onChange={(e) => setHraInput(e.target.value)}
                  />
                </label>
                <label>
                  <span>Special (₹)</span>
                  <input
                    type="number"
                    min={0}
                    disabled={!customSplit}
                    value={specialInput}
                    onChange={(e) => setSpecialInput(e.target.value)}
                  />
                </label>
              </div>

              <div className="payroll-statutory-grid">
                <label className="payroll-check-inline">
                  <input
                    type="checkbox"
                    checked={pfEnabled}
                    onChange={(e) => setPfEnabled(e.target.checked)}
                  />
                  <span>Provident Fund (12% Basic, max ₹1,800)</span>
                </label>
                <label className="payroll-check-inline">
                  <input
                    type="checkbox"
                    checked={ptEnabled}
                    onChange={(e) => setPtEnabled(e.target.checked)}
                  />
                  <span>Professional Tax (₹200 if ≥ ₹15k)</span>
                </label>
                <label>
                  <span>TDS Rate (%)</span>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    step={0.5}
                    value={tdsInput}
                    onChange={(e) => setTdsInput(e.target.value)}
                  />
                </label>
              </div>

              <label>
                <span>Compensation notes (optional)</span>
                <input
                  maxLength={500}
                  value={salaryNotes}
                  onChange={(e) => setSalaryNotes(e.target.value)}
                  placeholder="e.g. Approved Q4 revision"
                />
              </label>

              <div className="checkout-modal-footer">
                <button
                  type="button"
                  className="checkout-btn-cancel"
                  disabled={savingSalary}
                  onClick={() => setEditingSalaryFor(null)}
                >
                  Cancel
                </button>
                <Button type="submit" disabled={savingSalary}>
                  {savingSalary ? "Saving…" : "Save salary"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {editingAdjFor && (
        <div
          className="modal-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget && !savingAdj) setEditingAdjFor(null);
          }}
        >
          <div className="modal-dialog payroll-edit-modal" role="dialog" aria-modal="true" aria-labelledby="adj-modal-title">
            <div className="modal-header">
              <div>
                <h2 id="adj-modal-title">Monthly Bonus &amp; Deductions</h2>
                <p>{editingAdjFor.name} · {periodLabel(period)}</p>
              </div>
              <button
                type="button"
                className="checkout-close-btn"
                aria-label="Close adjustment dialog"
                disabled={savingAdj}
                onClick={() => setEditingAdjFor(null)}
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={saveAdjustment} className="payroll-modal-form">
              <div className="payroll-split-grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
                <label>
                  <span>Bonus / Incentive (₹ INR)</span>
                  <input
                    type="number"
                    min={0}
                    max={10000000}
                    value={bonusInput}
                    onChange={(e) => setBonusInput(e.target.value)}
                  />
                </label>
                <label>
                  <span>Other Deduction (₹ INR)</span>
                  <input
                    type="number"
                    min={0}
                    max={10000000}
                    value={deductionInput}
                    onChange={(e) => setDeductionInput(e.target.value)}
                  />
                </label>
              </div>
              <label>
                <span>Adjustment remarks</span>
                <input
                  maxLength={500}
                  value={adjNote}
                  onChange={(e) => setAdjNote(e.target.value)}
                  placeholder="e.g. Performance milestone bonus or advance recovery"
                />
              </label>
              <div className="checkout-modal-footer">
                <button
                  type="button"
                  className="checkout-btn-cancel"
                  disabled={savingAdj}
                  onClick={() => setEditingAdjFor(null)}
                >
                  Cancel
                </button>
                <Button type="submit" disabled={savingAdj}>
                  {savingAdj ? "Saving…" : "Save adjustment"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {payslipItem && (
        <div
          className="payslip-modal-overlay"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPayslipItem(null);
          }}
        >
          <div className="payslip-modal-card" role="dialog" aria-modal="true" aria-labelledby="payslip-title">
            <div className="payslip-header">
              <div className="payslip-brand">
                <h2 id="payslip-title">MetaMinds Pvt. Ltd. · Payslip</h2>
                <p>Salary statement for {periodLabel(period)}</p>
              </div>
              <button
                type="button"
                className="checkout-close-btn"
                aria-label="Close payslip"
                onClick={() => setPayslipItem(null)}
              >
                <X size={18} />
              </button>
            </div>

            <div className="payslip-employee-grid">
              <div><small>EMPLOYEE</small><strong>{payslipItem.name}</strong></div>
              <div><small>EMPLOYEE ID</small><strong>{payslipItem.code}</strong></div>
              <div><small>DEPARTMENT</small><strong>{payslipItem.department}</strong></div>
              <div><small>ATTENDANCE</small><strong>{payslipItem.presentDays} / {payslipItem.totalWorkingDays} days</strong></div>
            </div>

            <div className="payslip-breakdown-grid">
              <div className="payslip-col">
                <h3>Earnings</h3>
                <div><span>Basic Salary</span><strong>{formatInr(payslipItem.basic)}</strong></div>
                <div><span>House Rent Allowance (HRA)</span><strong>{formatInr(payslipItem.hra)}</strong></div>
                <div><span>Special Allowance</span><strong>{formatInr(payslipItem.special)}</strong></div>
                {payslipItem.bonus > 0 && <div><span>Monthly Bonus</span><strong>{formatInr(payslipItem.bonus)}</strong></div>}
                <div className="payslip-subtotal"><span>Gross Earnings</span><strong>{formatInr(payslipItem.gross + payslipItem.bonus)}</strong></div>
              </div>
              <div className="payslip-col">
                <h3>Deductions</h3>
                <div><span>Leave / Absence LOP ({payslipItem.unpaidDays}d)</span><strong>{formatInr(payslipItem.leaveDeduction)}</strong></div>
                <div><span>Provident Fund (PF)</span><strong>{formatInr(payslipItem.pf)}</strong></div>
                <div><span>Professional Tax</span><strong>{formatInr(payslipItem.pt)}</strong></div>
                <div><span>TDS</span><strong>{formatInr(payslipItem.tds)}</strong></div>
                {payslipItem.otherDeduction > 0 && <div><span>Other Deductions</span><strong>{formatInr(payslipItem.otherDeduction)}</strong></div>}
                <div className="payslip-subtotal"><span>Total Deductions</span><strong>{formatInr(payslipItem.totalDeductions)}</strong></div>
              </div>
            </div>

            <div className="payslip-net-banner">
              <span>Net Payable Salary</span>
              <strong>{formatInr(payslipItem.net)}</strong>
            </div>

            <div className="checkout-modal-footer" style={{ marginTop: 0 }}>
              <Button type="button" variant="secondary" onClick={() => window.print()}>
                <Printer size={15} /> Print Payslip
              </Button>
              <Button type="button" onClick={() => setPayslipItem(null)}>Close</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
