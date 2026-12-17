import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { Check, FileText, ShieldCheck, Upload } from "lucide-react";
import type { ApplicationDocumentType } from "../../types";
import { api } from "../../services/api";
import { BrandMark, Button } from "../../components/ui";

type CorrectionDocument = {
  docType: ApplicationDocumentType;
  label: string;
  currentName: string | null;
};

type CorrectionDetails = {
  fullName: string;
  email: string;
  message: string;
  documents: CorrectionDocument[];
};

type UploadedPdf = { dataUrl: string; fileName: string };

const MAX_DOCUMENT_BYTES = 2 * 1024 * 1024;

export function ApplicationCorrectionPage({ token }: { token: string }) {
  const [details, setDetails] = useState<CorrectionDetails | null>(null);
  const [uploads, setUploads] = useState<Partial<Record<ApplicationDocumentType, UploadedPdf>>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api<CorrectionDetails>(`/api/applications/correction?token=${encodeURIComponent(token)}`)
      .then((result) => {
        if (!cancelled) setDetails(result);
      })
      .catch((cause) => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : "This correction link could not be loaded.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [token]);

  async function handleFileChange(docType: ApplicationDocumentType, event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.type !== "application/pdf" || !file.name.toLowerCase().endsWith(".pdf")) {
      setError("Only PDF files are allowed for document uploads.");
      return;
    }
    if (file.size > MAX_DOCUMENT_BYTES) {
      setError("Each document must be smaller than 2 MB.");
      return;
    }
    setError("");
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => typeof reader.result === "string"
          ? resolve(reader.result)
          : reject(new Error("Unable to read the selected PDF."));
        reader.onerror = () => reject(new Error("Unable to read the selected PDF."));
        reader.readAsDataURL(file);
      });
      setUploads((current) => ({ ...current, [docType]: { dataUrl, fileName: file.name } }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to read the selected PDF.");
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!details) return;
    const missing = details.documents.filter((document) => !uploads[document.docType]);
    if (missing.length) {
      setError(`Upload a replacement PDF for: ${missing.map((document) => document.label).join(", ")}.`);
      return;
    }
    setSaving(true);
    setError("");
    try {
      await api("/api/applications/correction", {
        method: "POST",
        body: JSON.stringify({ token, documents: uploads }),
      });
      setSubmitted(true);
      const cleanUrl = new URL(window.location.href);
      cleanUrl.searchParams.delete("correction");
      window.history.replaceState({}, "", `${cleanUrl.pathname}${cleanUrl.search}${cleanUrl.hash}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to submit corrected documents.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="application-shell">
      <div className="application-top"><BrandMark /></div>
      <section className="application-card">
        <div className="application-heading">
          <span className="round-icon"><FileText size={20} /></span>
          <div>
            <p className="eyebrow">METAMINDS PVT. LTD. · DOCUMENT REVIEW</p>
            <h1>{submitted ? "Documents submitted" : "Replace requested documents"}</h1>
            <p>{submitted
              ? "Your corrected documents have been sent to HR for review."
              : "Upload a replacement PDF for each document requested by HR. Other application details and documents do not need to be resubmitted."}</p>
          </div>
        </div>

        {loading ? (
          <p role="status">Loading your secure correction request…</p>
        ) : submitted ? (
          <div className="notice notice-success" role="status">
            <Check size={18} />
            <span>Your application remains pending. HR will review the corrected documents.</span>
          </div>
        ) : details ? (
          <form onSubmit={submit} className="form-grid">
            <div className="notice notice-warning full-width">
              <ShieldCheck size={18} />
              <span>
                Request for <strong>{details.fullName}</strong> ({details.email}): {details.message}
              </span>
            </div>
            {details.documents.map((document) => (
              <label className="full-width doc-box doc-box-active" key={document.docType}>
                <span className="doc-title">{document.label} <b className="required-star">*</b></span>
                <small className="field-help">Current file: {document.currentName || "No file recorded"}</small>
                <input
                  type="file"
                  accept="application/pdf,.pdf"
                  onChange={(event) => void handleFileChange(document.docType, event)}
                />
                {uploads[document.docType] && (
                  <span className="doc-status-ready">
                    <Check size={13} /> {uploads[document.docType]?.fileName}
                  </span>
                )}
              </label>
            ))}
            <p className="field-help full-width">PDF only, maximum 2 MB per document. Your files are encrypted before storage.</p>
            {error && <p className="form-error full-width" role="alert">{error}</p>}
            <div className="form-actions full-width">
              <Button type="submit" disabled={saving}>
                <Upload size={16} /> {saving ? "Submitting…" : "Submit corrected documents"}
              </Button>
            </div>
          </form>
        ) : (
          <p className="form-error" role="alert">{error || "This correction link is unavailable."}</p>
        )}
      </section>
    </main>
  );
}
