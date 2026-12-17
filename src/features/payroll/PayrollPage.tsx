// Temporarily commented out — Payroll is disabled for now.
/*
import { useEffect, useState } from "react";
import { CalendarCheck2, CheckCircle2, CreditCard, FileSpreadsheet, Lock, ShieldCheck, Users } from "lucide-react";
import { api } from "../../services/api";
import { PageHeader } from "../../components/ui/PageHeader";
import { UserAvatar } from "../../components/ui/UserAvatar";
import { EmptyState } from "../../components/ui/EmptyState";
import { LoadingState } from "../../components/ui/LoadingState";

type PayrollRosterMember = {
  id: number;
  employeeId: string;
  name: string;
  email: string;
  employmentType: string;
  position?: string | null;
  department?: string | null;
  photoUrl?: string | null;
  accountActive: number;
};

export function PayrollPage() {
  const [employees, setEmployees] = useState<PayrollRosterMember[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    api<PayrollRosterMember[]>("/api/employees")
      .then((rows) => {
        if (active) setEmployees(rows);
      })
      .catch(() => {
        if (active) setEmployees([]);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const requirements = [
    {
      title: "Salary structures & effective dates",
      detail: "Approved pay grades, allowances, and effective-date history per employee.",
      icon: <FileSpreadsheet size={18} />,
    },
    {
      title: "Attendance & leave pay treatment",
      detail: "Confirmed payable-day rules, paid leave entitlements, and overtime policy.",
      icon: <CalendarCheck2 size={18} />,
    },
    {
      title: "Statutory deductions & audit controls",
      detail: "Tax withholding, PF/ESI rules, payment reconciliation, and HR sign-off.",
      icon: <Lock size={18} />,
    },
  ];

  return (
    <div className="page-content">
      <PageHeader
        title="Payroll & compensation"
        subtitle="Payroll calculations and disbursement are safely locked until company-approved compensation and statutory policies are configured."
      />

      <section className="panel" style={{ marginBottom: "20px" }}>
        <div className="panel-heading">
          <div>
            <h2>
              <CreditCard size={19} style={{ verticalAlign: "middle", marginRight: 8 }} />
              Payroll engine is safely disabled
            </h2>
            <p>MetaMinds does not estimate salaries, deductions, tax, payable days, or payment status.</p>
          </div>
          <span className="status-pill status-inactive">Not configured</span>
        </div>

        <div className="notice notice-warning compact-notice" style={{ marginBottom: "18px" }}>
          <ShieldCheck size={18} />
          <div>
            <strong>Configuration required before payroll runs can be enabled</strong>
            <p>
              No figures on this screen should be treated as a pay statement or payment confirmation until the
              checklist below is approved and audited.
            </p>
          </div>
        </div>

        <div className="payroll-readiness-grid">
          {requirements.map((item) => (
            <div key={item.title} className="payroll-readiness-card">
              <div className="payroll-readiness-icon">{item.icon}</div>
              <div>
                <strong>{item.title}</strong>
                <p>{item.detail}</p>
                <span className="payroll-pending-tag">
                  <CheckCircle2 size={12} /> Policy pending
                </span>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>
              <Users size={19} style={{ verticalAlign: "middle", marginRight: 8 }} />
              Eligible staff roster
            </h2>
            <p>Active employees and interns who will be included once payroll rules are enabled.</p>
          </div>
          <span className="panel-badge">{employees.length} staff</span>
        </div>

        {loading ? (
          <LoadingState />
        ) : employees.length ? (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Employee</th>
                  <th>Role &amp; Department</th>
                  <th>Type</th>
                  <th>Pay status</th>
                </tr>
              </thead>
              <tbody>
                {employees.map((emp) => (
                  <tr key={emp.id}>
                    <td>
                      <div className="employee-cell-with-avatar">
                        <UserAvatar user={{ name: emp.name, photoUrl: emp.photoUrl }} className="table-avatar" />
                        <div>
                          <strong>{emp.name}</strong>
                          <small className="table-sub">{emp.employeeId}</small>
                        </div>
                      </div>
                    </td>
                    <td>
                      <div>{emp.position || "—"}</div>
                      <small className="table-sub">{emp.department || "Unassigned"}</small>
                    </td>
                    <td style={{ textTransform: "capitalize" }}>{emp.employmentType}</td>
                    <td>
                      <span className="status-pill status-inactive">Policy not configured</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            title="No staff records found"
            detail="Approved employees will appear here once onboarded."
            icon={<CreditCard size={22} />}
          />
        )}
      </section>
    </div>
  );
}
*/
export {};
