import type { ReactNode } from "react";
import { CreditCard, FileText, GraduationCap, IdCard, ShieldCheck } from "lucide-react";
import type { ApplicationDocumentType } from "../../types";

export type DecryptedPreviewDoc = {
  docType?: ApplicationDocumentType;
  title: string;
  originalName: string;
  mimeType: string;
  previewUrl: string;
  isBlob: boolean;
};

export const APPLICATION_DOC_LABELS: Array<{
  key: ApplicationDocumentType;
  title: string;
  icon: ReactNode;
}> = [
  { key: "education10thDoc", title: "10th / SSC Certificate", icon: <GraduationCap size={15} /> },
  { key: "educationInterDoc", title: "Intermediate / 12th Certificate", icon: <GraduationCap size={15} /> },
  { key: "educationHigherDoc", title: "Undergraduate (UG) Certificate", icon: <GraduationCap size={15} /> },
  { key: "educationPgDoc", title: "Postgraduate (PG) Certificate", icon: <GraduationCap size={15} /> },
  { key: "panFront", title: "PAN Card (Front)", icon: <CreditCard size={15} /> },
  { key: "panBack", title: "PAN Card (Back)", icon: <CreditCard size={15} /> },
  { key: "aadharFront", title: "Aadhaar Card (Front)", icon: <IdCard size={15} /> },
  { key: "aadharBack", title: "Aadhaar Card (Back)", icon: <IdCard size={15} /> },
  { key: "experienceLetter", title: "Experience Letter", icon: <FileText size={15} /> },
  { key: "paySlip", title: "Pay Slip", icon: <FileText size={15} /> },
  { key: "offerLetter", title: "Offer Letter", icon: <FileText size={15} /> },
];

export function applicationDocumentTitle(docType: ApplicationDocumentType): string {
  return APPLICATION_DOC_LABELS.find((item) => item.key === docType)?.title ?? docType;
}

/**
 * Convert an encrypted PDF data URL into a view-only Blob URL with PDF toolbar/downloads hidden.
 */
export function toViewOnlyPdfUrl(dataUrl: string): { previewUrl: string; isBlob: boolean } {
  try {
    const [, base64 = ""] = dataUrl.split(",");
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    const blob = new Blob([bytes], { type: "application/pdf" });
    return { previewUrl: `${URL.createObjectURL(blob)}#toolbar=0&navpanes=0&scrollbar=1&view=FitH`, isBlob: true };
  } catch {
    return { previewUrl: dataUrl, isBlob: false };
  }
}

export function buildDecryptedPreviewDoc(
  doc: { docType?: ApplicationDocumentType; originalName: string; mimeType: string; dataUrl: string },
  title: string,
): DecryptedPreviewDoc {
  const preview = doc.mimeType === "application/pdf"
    ? toViewOnlyPdfUrl(doc.dataUrl)
    : { previewUrl: doc.dataUrl, isBlob: false };
  return {
    docType: doc.docType,
    title,
    originalName: doc.originalName,
    mimeType: doc.mimeType,
    ...preview,
  };
}

export interface ReadOnlyDocumentViewerProps {
  doc: DecryptedPreviewDoc;
  compact?: boolean;
}

/**
 * Compact view-only encrypted document preview: keeps previews bounded (no oversized lightbox)
 * and disables direct downloads, right-click save menus, and image dragging.
 */
export function ReadOnlyDocumentViewer({ doc, compact = false }: ReadOnlyDocumentViewerProps) {
  return (
    <div
      className={`doc-inspector-content ${compact ? "doc-inspector-content-compact" : ""}`}
      onContextMenu={(event) => event.preventDefault()}
      onDragStart={(event) => event.preventDefault()}
    >
      {doc.mimeType.startsWith("image/") ? (
        <div className="doc-readonly-stage">
          <img
            src={doc.previewUrl}
            alt={doc.title}
            className="doc-inspector-img"
            draggable={false}
            onContextMenu={(event) => event.preventDefault()}
            onDragStart={(event) => event.preventDefault()}
          />
          <span className="doc-readonly-badge">
            <ShieldCheck size={13} aria-hidden="true" /> View only · Download disabled
          </span>
        </div>
      ) : (
        <div className="doc-readonly-stage doc-readonly-stage-pdf">
          <iframe
            src={doc.previewUrl}
            title={doc.title}
            className="doc-inspector-frame"
          />
          <span className="doc-readonly-badge">
            <ShieldCheck size={13} aria-hidden="true" /> View only · Download disabled
          </span>
        </div>
      )}
    </div>
  );
}
