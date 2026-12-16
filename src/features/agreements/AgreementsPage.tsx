import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight,
  Check,
  CheckCircle2,
  Clock3,
  FileCheck2,
  FileUp,
  Hourglass,
  Search,
  Send,
  ShieldCheck,
  Users,
} from "lucide-react";
import { api } from "../../services/api";
import type { NotifyFn } from "../../types";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { LoadingState } from "../../components/ui/LoadingState";
import { PageHeader } from "../../components/ui/PageHeader";
import { UserAvatar } from "../../components/ui/UserAvatar";

type EmploymentType = "employee" | "intern";
type AgreementStatus = "pending" | "sent" | "done" | "expired";

type AgreementTemplate = {
  id: number;
  employmentType: EmploymentType;
  version: number;
  originalName: string;
  sizeBytes: number;
  updatedAt: string;
};

type AgreementEmployee = {
  id: number;
  employeeId: string;
  name: string;
  employmentType: EmploymentType;
  position: string;
  department: string | null;
  email: string;
};

type AgreementRow = {
  id: number;
  employeeId: number;
  employeeName: string;
  employeeCode: string;
  photoUrl: string | null;
  email: string;
  employmentType: EmploymentType;
  position: string;
  department: string | null;
  status: AgreementStatus;
  sentAt: string;
  deadlineStartedAt: string | null;
  dueAt: string | null;
  completedAt: string | null;
  templateName: string;
  templateVersion: number;
};

type AgreementsResponse = {
  templates: AgreementTemplate[];
  employees: AgreementEmployee[];
  agreements: AgreementRow[];
  counts: Record<AgreementStatus, number>;
};

type UploadItem = {
  file: File;
  employmentType: EmploymentType | "";
};

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error(`Could not read ${file.name}.`));
    };
    reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
    reader.readAsDataURL(file);
  });
}

function suggestedType(fileName: string): EmploymentType | "" {
  const name = fileName.toLowerCase();
  if (name.includes("intern")) return "intern";
  if (name.includes("employee") || name.includes("full-time") || name.includes("fulltime")) return "employee";
  return "";
}

function fileSizeLabel(sizeBytes: number) {
  return `${Math.max(1, Math.ceil(sizeBytes / 1024))} KB`;
}

function dateLabel(value: string | null) {
  if (!value) return "Awaiting first check-in";
  const date = new Date(value);
  return Number.isNaN(date.valueOf())
    ? "Not available"
    : new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function typeLabel(value: EmploymentType) {
  return value === "intern" ? "Intern" : "Full-time employee";
}

const statusLabels: Record<AgreementStatus, string> = {
  pending: "Pending",
  sent: "Sent",
  done: "Done",
  expired: "Expired",
};

export function AgreementsPage({ notify }: { notify: NotifyFn }) {
  const [data, setData] = useState<AgreementsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [uploadItems, setUploadItems] = useState<UploadItem[]>([]);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [assignmentEmployeeId, setAssignmentEmployeeId] = useState("");
  const [assignBusy, setAssignBusy] = useState(false);
  const [employeeQuery, setEmployeeQuery] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setData(await api<AgreementsResponse>("/api/company-agreements"));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load company agreements.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const employeeById = useMemo(
    () => new Map((data?.employees ?? []).map((employee) => [String(employee.id), employee])),
    [data?.employees],
  );
  const selectedEmployee = employeeById.get(assignmentEmployeeId) ?? null;
  const selectedTemplate = selectedEmployee
    ? data?.templates.find((template) => template.employmentType === selectedEmployee.employmentType)
    : null;
  const filteredEmployees = (data?.employees ?? []).filter((employee) =>
    `${employee.name} ${employee.position} ${employee.department ?? ""} ${employee.employeeId}`
      .toLowerCase()
      .includes(employeeQuery.trim().toLowerCase()),
  );

  function chooseFiles(files: FileList | null) {
    const selected = Array.from(files ?? []);
    if (selected.length !== 2) {
      setError("Select exactly two PDF files together: one employee agreement and one intern agreement.");
      setUploadItems([]);
      return;
    }
    if (selected.some((file) => file.type !== "application/pdf" || !file.name.toLowerCase().endsWith(".pdf"))) {
      setError("Both agreement templates must be PDF files.");
      setUploadItems([]);
      return;
    }
    if (selected.some((file) => file.size === 0 || file.size > 2 * 1024 * 1024)) {
      setError("Each agreement PDF must be smaller than 2 MB.");
      setUploadItems([]);
      return;
    }
    setError("");
    setUploadItems(selected.map((file) => ({ file, employmentType: suggestedType(file.name) })));
  }

  async function uploadTemplates() {
    if (uploadItems.length !== 2 || uploadItems.some((item) => !item.employmentType)) {
      setError("Assign one selected PDF to Employee and the other to Intern.");
      return;
    }
    if (new Set(uploadItems.map((item) => item.employmentType)).size !== 2) {
      setError("Choose one employee agreement and one intern agreement.");
      return;
    }
    setUploadBusy(true);
    setError("");
    try {
      const templates = await Promise.all(uploadItems.map(async ({ file, employmentType }) => ({
        originalName: file.name,
        employmentType,
        dataUrl: await readFileAsDataUrl(file),
      })));
      await api("/api/company-agreements/templates", {
        method: "POST",
        body: JSON.stringify({ templates }),
      });
      setUploadItems([]);
      if (fileInputRef.current) fileInputRef.current.value = "";
      notify("Both agreement templates were uploaded and encrypted.");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not upload the agreement templates.");
    } finally {
      setUploadBusy(false);
    }
  }

  async function sendAgreement() {
    if (!selectedEmployee || !selectedTemplate || assignBusy) return;
    setAssignBusy(true);
    setError("");
    try {
      await api("/api/company-agreements/assign", {
        method: "POST",
        body: JSON.stringify({ employeeId: selectedEmployee.id }),
      });
      notify(`Agreement sent to ${selectedEmployee.name}.`);
      setAssignmentEmployeeId("");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not send this agreement.");
    } finally {
      setAssignBusy(false);
    }
  }

  return (
    <div className="page-content agreements-page">
      <PageHeader
        title="Agreements & Policies"
        subtitle="Publish the right company agreement for each employee or intern, then track acknowledgement through completion."
        action={
          <span className="agreements-secure-chip">
            <ShieldCheck size={15} aria-hidden="true" /> Encrypted and access-controlled
          </span>
        }
      />

      {error && <div className="agreement-page-error" role="alert">{error}</div>}

      <section className="agreement-metrics-grid" aria-label="Agreement status summary">
        {([
          ["pending", "Pending", "48-hour window in progress", <Hourglass size={19} />],
          ["sent", "Sent", "Awaiting first check-in", <Send size={19} />],
          ["done", "Done", "Signed and filed", <CheckCircle2 size={19} />],
          ["expired", "Expired", "Needs a new assignment", <Clock3 size={19} />],
        ] as const).map(([key, title, caption, icon]) => (
          <article className={`agreement-metric-card agreement-metric-${key}`} key={key}>
            <span className="agreement-metric-icon">{icon}</span>
            <span className="agreement-metric-copy">
              <span>{title}</span>
              <strong>{data?.counts[key] ?? 0}</strong>
              <small>{caption}</small>
            </span>
          </article>
        ))}
      </section>

      <section className="agreement-admin-grid">
        <article className="panel agreement-upload-card">
          <div className="agreement-admin-card-heading">
            <span className="agreement-admin-heading-icon"><FileUp size={19} /></span>
            <div>
              <span className="agreement-section-kicker">TEMPLATE LIBRARY</span>
              <h2>Upload both agreement templates</h2>
              <p>One upload control accepts the employee and intern PDFs together.</p>
            </div>
          </div>

          <label className={`agreement-dropzone ${uploadItems.length ? "has-files" : ""}`}>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="application/pdf,.pdf"
              aria-label="Choose employee and intern agreement PDFs"
              onChange={(event) => chooseFiles(event.currentTarget.files)}
            />
            <span className="agreement-dropzone-icon"><FileUp size={21} /></span>
            <strong>{uploadItems.length ? "Choose different PDFs" : "Choose the two agreement PDFs"}</strong>
            <span>Select 2 files · Employee and Intern · PDF · 2 MB maximum each</span>
          </label>

          {uploadItems.length > 0 && (
            <div className="agreement-upload-file-list">
              {uploadItems.map((item, index) => (
                <div className="agreement-upload-file" key={`${item.file.name}-${index}`}>
                  <span className="agreement-file-icon"><FileCheck2 size={17} /></span>
                  <div className="agreement-file-copy">
                    <strong title={item.file.name}>{item.file.name}</strong>
                    <small>{fileSizeLabel(item.file.size)}</small>
                  </div>
                  <label>
                    <span className="sr-only">Agreement type for {item.file.name}</span>
                    <select
                      value={item.employmentType}
                      onChange={(event) => {
                        const employmentType = event.currentTarget.value as EmploymentType | "";
                        setUploadItems((current) => current.map((upload, uploadIndex) =>
                          uploadIndex === index ? { ...upload, employmentType } : upload,
                        ));
                      }}
                    >
                      <option value="">Choose type</option>
                      <option value="employee">Employee</option>
                      <option value="intern">Intern</option>
                    </select>
                  </label>
                </div>
              ))}
              <Button type="button" onClick={() => void uploadTemplates()} disabled={uploadBusy}>
                <Check size={16} aria-hidden="true" />
                {uploadBusy ? "Uploading securely…" : "Upload both agreements"}
              </Button>
            </div>
          )}

          <div className="agreement-template-status">
            {(["employee", "intern"] as const).map((type) => {
              const template = data?.templates.find((item) => item.employmentType === type);
              return (
                <div key={type} className={template ? "is-ready" : "is-missing"}>
                  <span>{template ? <CheckCircle2 size={16} /> : <Clock3 size={16} />}</span>
                  <div>
                    <strong>{typeLabel(type)} agreement</strong>
                    <small>
                      {template
                        ? `${template.originalName} · Version ${template.version}`
                        : "Template not uploaded"}
                    </small>
                  </div>
                </div>
              );
            })}
          </div>
        </article>

        <article className="panel agreement-send-card">
          <div className="agreement-admin-card-heading">
            <span className="agreement-admin-heading-icon agreement-send-icon"><Send size={18} /></span>
            <div>
              <span className="agreement-section-kicker">SEND TO EMPLOYEE</span>
              <h2>Assign an agreement</h2>
              <p>The correct template is selected automatically from employment type.</p>
            </div>
          </div>

          <label className="agreement-search-label">
            <span>Find a profile</span>
            <span className="agreement-search-wrap">
              <Search size={16} aria-hidden="true" />
              <input
                value={employeeQuery}
                onChange={(event) => setEmployeeQuery(event.target.value)}
                placeholder="Search name, position, department"
              />
            </span>
          </label>
          <label className="agreement-select-label">
            <span>Employee profile</span>
            <select
              value={assignmentEmployeeId}
              onChange={(event) => setAssignmentEmployeeId(event.currentTarget.value)}
            >
              <option value="">Select an employee or intern</option>
              {filteredEmployees.map((employee) => (
                <option key={employee.id} value={employee.id}>
                  {employee.name} · {employee.position} · {typeLabel(employee.employmentType)}
                </option>
              ))}
            </select>
          </label>

          {selectedEmployee ? (
            <div className="agreement-selected-profile">
              <span className="agreement-selected-avatar"><Users size={19} /></span>
              <div>
                <strong>{selectedEmployee.name}</strong>
                <span>{selectedEmployee.position} · {selectedEmployee.department || "Department not set"}</span>
                <small>{selectedEmployee.email} · {selectedEmployee.employeeId}</small>
              </div>
              <span className={`agreement-type-tag ${selectedEmployee.employmentType}`}>
                {typeLabel(selectedEmployee.employmentType)}
              </span>
            </div>
          ) : (
            <div className="agreement-selection-empty">
              <Users size={19} />
              <span>Choose a profile to review the recipient and agreement type.</span>
            </div>
          )}

          {selectedEmployee && (
            <div className="agreement-assignment-note">
              <Clock3 size={16} aria-hidden="true" />
              <span>The employee receives a portal notification. The 48-hour due window starts at their first check-in after assignment.</span>
            </div>
          )}

          <Button
            type="button"
            className="agreement-send-button"
            disabled={!selectedEmployee || !selectedTemplate || assignBusy}
            onClick={() => void sendAgreement()}
          >
            <Send size={16} aria-hidden="true" />
            {assignBusy ? "Sending…" : "Send agreement"}
            <ArrowUpRight size={16} aria-hidden="true" />
          </Button>
          {selectedEmployee && !selectedTemplate && (
            <p className="agreement-missing-template" role="status">
              Upload the {typeLabel(selectedEmployee.employmentType).toLowerCase()} agreement before assigning it.
            </p>
          )}
        </article>
      </section>

      <section className="panel agreement-history-card">
        <div className="agreement-history-heading">
          <div>
            <span className="agreement-section-kicker">EMPLOYEE ACKNOWLEDGEMENTS</span>
            <h2>Agreement activity</h2>
            <p>Sent assignments, first-check-in deadlines, and completed signatures.</p>
          </div>
          <span className="agreement-history-count">{data?.agreements.length ?? 0} records</span>
        </div>
        {loading ? (
          <LoadingState />
        ) : data?.agreements.length ? (
          <div className="agreement-table-wrap">
            <table className="agreement-table">
              <thead>
                <tr>
                  <th>Employee</th>
                  <th>Agreement</th>
                  <th>Status</th>
                  <th>Sent</th>
                  <th>Deadline / completion</th>
                </tr>
              </thead>
              <tbody>
                {data.agreements.map((agreement) => (
                  <tr key={agreement.id}>
                    <td>
                      <div className="agreement-employee-cell">
                        <UserAvatar
                          user={{ name: agreement.employeeName, photoUrl: agreement.photoUrl }}
                          className="agreement-employee-avatar"
                        />
                        <div>
                          <strong>{agreement.employeeName}</strong>
                          <small>{agreement.position} · {agreement.employeeCode}</small>
                        </div>
                      </div>
                    </td>
                    <td>
                      <strong>{typeLabel(agreement.employmentType)}</strong>
                      <small>{agreement.templateName} · v{agreement.templateVersion}</small>
                    </td>
                    <td>
                      <span className={`agreement-status-pill agreement-status-${agreement.status}`}>
                        {statusLabels[agreement.status]}
                      </span>
                    </td>
                    <td>{dateLabel(agreement.sentAt)}</td>
                    <td>
                      {agreement.status === "done"
                        ? dateLabel(agreement.completedAt)
                        : agreement.status === "sent"
                          ? "Starts at first check-in"
                          : dateLabel(agreement.dueAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            title="No agreement activity yet"
            detail="Upload both templates, select an employee profile, and send the relevant agreement."
            icon={<FileCheck2 size={22} />}
          />
        )}
      </section>
    </div>
  );
}
