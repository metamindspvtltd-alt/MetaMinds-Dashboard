import {
  Fragment,
  useState,
  useEffect,
  useMemo,
  useRef,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import {
  BriefcaseBusiness,
  Check,
  UserRound,
  Camera,
  Upload,
  X,
  ShieldCheck,
  Mail,
  Eye,
  EyeOff,
  ArrowUpRight,
  FileText,
  GraduationCap,
  CreditCard,
  IdCard,
  PenLine,
} from "lucide-react";
import { api } from "../../services/api";
import { BrandMark, Button } from "../../components/ui";
import type { ApplicationDocumentType } from "../../types";

type UploadedDoc = { dataUrl: string; fileName: string };

const ALLOWED_DOC_TYPES = new Set(["application/pdf"]);
const MAX_DOC_BYTES = 2 * 1024 * 1024;
const EDUCATION_LEVELS: Array<{ value: string; documents: ApplicationDocumentType[] }> = [
  { value: "10th / SSC", documents: ["education10thDoc"] },
  { value: "Intermediate / 12th", documents: ["education10thDoc", "educationInterDoc"] },
  { value: "Undergraduate (UG)", documents: ["education10thDoc", "educationInterDoc", "educationHigherDoc"] },
  { value: "Postgraduate (PG)", documents: ["education10thDoc", "educationInterDoc", "educationHigherDoc", "educationPgDoc"] },
] as const;

const DOCUMENT_SPECS: Array<{
  key: ApplicationDocumentType;
  group: "education" | "identity" | "experience" | "legacy";
  label: string;
  helper: string;
  icon: ReactNode;
}> = [
  {
    key: "education10thDoc",
    group: "education",
    label: "10th / SSC Certificate",
    helper: "Upload your 10th class marks memo or pass certificate.",
    icon: <GraduationCap size={16} />,
  },
  {
    key: "educationInterDoc",
    group: "education",
    label: "Intermediate / 12th Certificate",
    helper: "Upload your Intermediate / +2 marks memo or pass certificate.",
    icon: <GraduationCap size={16} />,
  },
  {
    key: "educationHigherDoc",
    group: "education",
    label: "Undergraduate (UG) Certificate",
    helper: "Upload your undergraduate degree certificate or consolidated marks memo.",
    icon: <GraduationCap size={16} />,
  },
  {
    key: "educationPgDoc",
    group: "education",
    label: "Postgraduate (PG) Certificate",
    helper: "Upload your postgraduate degree certificate or consolidated marks memo.",
    icon: <GraduationCap size={16} />,
  },
  {
    key: "panFront",
    group: "identity",
    label: "PAN Card (Front)",
    helper: "Upload the front side of your PAN card.",
    icon: <CreditCard size={16} />,
  },
  {
    key: "aadharFront",
    group: "identity",
    label: "Aadhaar Card (Front)",
    helper: "Upload the front side of your Aadhaar card.",
    icon: <IdCard size={16} />,
  },
  {
    key: "aadharBack",
    group: "identity",
    label: "Aadhaar Card (Back)",
    helper: "Upload the back side of your Aadhaar card.",
    icon: <IdCard size={16} />,
  },
  {
    key: "experienceLetter",
    group: "experience",
    label: "Experience Letter",
    helper: "Upload the experience letter from your previous company.",
    icon: <FileText size={16} />,
  },
  {
    key: "paySlip",
    group: "experience",
    label: "Pay Slip",
    helper: "Upload a recent pay slip from your previous company.",
    icon: <FileText size={16} />,
  },
  {
    key: "offerLetter",
    group: "legacy",
    label: "Offer Letter",
    helper: "Upload the offer letter from your previous company.",
    icon: <FileText size={16} />,
  },
];

function DocumentUploadBox({
  id,
  label,
  helper,
  value,
  icon,
  onChange,
}: {
  id: string;
  label: string;
  helper: string;
  value: UploadedDoc | null;
  icon: ReactNode;
  onChange: (doc: UploadedDoc | null) => void;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const [uploadError, setUploadError] = useState("");

  function handleFile(file?: File) {
    if (!file) return;
    if (!ALLOWED_DOC_TYPES.has(file.type)) {
      setUploadError("Only PDF files are allowed.");
      return;
    }
    if (file.size > MAX_DOC_BYTES) {
      setUploadError("File size must be less than 2 MB.");
      return;
    }
    setUploadError("");
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        onChange({ dataUrl: reader.result, fileName: file.name });
      } else {
        setUploadError("Unable to read the selected file.");
      }
    };
    reader.onerror = () => setUploadError("Unable to read the selected file.");
    reader.readAsDataURL(file);
  }

  return (
    <div
      className={`doc-box ${value ? "doc-box-active" : ""} ${dragOver ? "doc-box-dragover" : ""}`}
      onDragOver={(event) => { event.preventDefault(); setDragOver(true); }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        setDragOver(false);
        handleFile(event.dataTransfer.files?.[0]);
      }}
    >
      <div className="doc-box-header">
        <span className="doc-box-title-wrap">
          <span className="doc-icon-chip" aria-hidden="true">{icon}</span>
          <span className="doc-title">{label} <b className="required-star">*</b></span>
        </span>
        {value ? (
          <span className="doc-status-ready"><Check size={13} aria-hidden="true" /> Attached</span>
        ) : (
          <span className="doc-status-pending">Required</span>
        )}
      </div>
      <p className="doc-box-helper">{helper}</p>

      {value ? (
        <div className="doc-preview-card">
          {value.dataUrl.startsWith("data:image/") ? (
            <img src={value.dataUrl} alt={label} className="doc-preview-thumb" />
          ) : (
            <div className="doc-pdf-fallback"><FileText size={24} aria-hidden="true" /><span>PDF</span></div>
          )}
          <div className="doc-preview-meta">
            <span className="doc-preview-success">{value.fileName}</span>
            <div className="doc-preview-buttons">
              <button type="button" className="text-button" onClick={() => fileInputRef.current?.click()}>
                Replace
              </button>
              <button type="button" className="text-button text-danger" onClick={() => onChange(null)}>
                Remove
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div
          className="doc-dropzone"
          role="button"
          tabIndex={0}
          aria-label={`Upload ${label}`}
          onClick={() => fileInputRef.current?.click()}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              fileInputRef.current?.click();
            }
          }}
        >
          <Upload size={16} aria-hidden="true" />
          <span>Click or drag a PDF file (max 2 MB)</span>
        </div>
      )}
      {uploadError && <p className="doc-upload-error" role="alert">{uploadError}</p>}

      <input
        id={id}
        ref={fileInputRef}
        type="file"
        aria-label={label}
        accept="application/pdf,.pdf"
        style={{ display: "none" }}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          handleFile(file);
        }}
      />
    </div>
  );
}

function SignatureCapture({
  value,
  onChange,
  onError,
}: {
  value: string;
  onChange: (value: string) => void;
  onError: (message: string) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawingRef = useRef(false);
  const [mode, setMode] = useState<"draw" | "upload">("draw");

  useEffect(() => {
    if (mode !== "draw" || !value || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const context = canvas.getContext("2d");
    if (!context) return;
    const image = new Image();
    image.onload = () => {
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
    };
    image.src = value;
  }, [mode, value]);

  function pointFromEvent(event: ReactPointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) * (canvas.width / rect.width),
      y: (event.clientY - rect.top) * (canvas.height / rect.height),
    };
  }

  function startDrawing(event: ReactPointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    const point = pointFromEvent(event);
    if (!canvas || !point) return;
    event.preventDefault();
    canvas.setPointerCapture(event.pointerId);
    drawingRef.current = true;
    const context = canvas.getContext("2d");
    if (!context) return;
    context.strokeStyle = "#0f172a";
    context.lineWidth = 2.5;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.beginPath();
    context.moveTo(point.x, point.y);
  }

  function draw(event: ReactPointerEvent<HTMLCanvasElement>) {
    if (!drawingRef.current) return;
    const canvas = canvasRef.current;
    const point = pointFromEvent(event);
    if (!canvas || !point) return;
    event.preventDefault();
    const context = canvas.getContext("2d");
    if (!context) return;
    context.lineTo(point.x, point.y);
    context.stroke();
  }

  function finishDrawing() {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    const canvas = canvasRef.current;
    if (canvas) onChange(canvas.toDataURL("image/png"));
  }

  function clear() {
    const canvas = canvasRef.current;
    canvas?.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
    onChange("");
  }

  function upload(file?: File) {
    if (!file) return;
    if (!["image/png", "image/jpeg", "image/jpg", "image/webp"].includes(file.type)) {
      onError("Signature: please choose a JPG, PNG, or WebP image.");
      return;
    }
    if (file.size > MAX_DOC_BYTES) {
      onError("Signature: file size must be less than 2 MB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") onChange(reader.result);
    };
    reader.onerror = () => onError("Signature: unable to read the selected file.");
    reader.readAsDataURL(file);
  }

  return (
    <div className="intern-signature-capture">
      <div className="intern-signature-tabs" role="group" aria-label="Signature method">
        <button type="button" className={mode === "draw" ? "is-active" : ""} onClick={() => setMode("draw")}>
          <PenLine size={15} /> Draw signature
        </button>
        <button type="button" className={mode === "upload" ? "is-active" : ""} onClick={() => setMode("upload")}>
          <Upload size={15} /> Upload signature
        </button>
      </div>
      {mode === "draw" ? (
        <div className="intern-signature-draw">
          <canvas
            ref={canvasRef}
            width={720}
            height={180}
            aria-label="Draw your signature"
            onPointerDown={startDrawing}
            onPointerMove={draw}
            onPointerUp={finishDrawing}
            onPointerCancel={finishDrawing}
          />
          <button type="button" onClick={clear}>Clear signature</button>
        </div>
      ) : (
        <label className="intern-signature-upload">
          <input
            type="file"
            accept="image/png,image/jpeg,image/jpg,image/webp"
            onChange={(event) => {
              upload(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
          <Upload size={18} />
          <span>{value ? "Replace uploaded signature" : "Choose signature image"}</span>
        </label>
      )}
      {value && mode === "upload" && <img src={value} alt="Uploaded signature preview" className="intern-signature-preview" />}
    </div>
  );
}

type InternAgreementForm = {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  position: string;
  department: string;
  proposedJoiningDate: string;
  internReportingManager: string;
  internAgreementRead: boolean;
  internAgreementTerms: boolean;
  internAgreementTruth: boolean;
  internAgreementLegalName: string;
};

function InternAgreementDialog({
  open,
  form,
  onClose,
  onUpdate,
  onAccept,
}: {
  open: boolean;
  form: InternAgreementForm;
  onClose: () => void;
  onUpdate: (key: keyof InternAgreementForm, value: string | boolean) => void;
  onAccept: () => void;
}) {
  if (!open) return null;
  const fullName = `${form.firstName} ${form.lastName}`.trim();
  const canAccept =
    form.internAgreementRead
    && form.internAgreementTerms
    && form.internAgreementTruth
    && form.internAgreementLegalName.trim().length >= 2;

  return (
    <div
      className="intern-agreement-overlay"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section role="dialog" aria-modal="true" aria-labelledby="intern-agreement-title" className="intern-agreement-dialog">
        <header className="intern-agreement-header">
          <div>
            <h2 id="intern-agreement-title">Online Unpaid Internship Terms, Confidentiality &amp; Intellectual Property Agreement</h2>
            <p>Read the complete agreement and submit the electronic acceptance form.</p>
          </div>
          <button type="button" aria-label="Close agreement" onClick={onClose}><X size={18} /></button>
        </header>
        <div className="intern-agreement-layout">
          <div className="intern-agreement-document">
            <iframe
              src="/meta-minds-intern-agreement.pdf#toolbar=1&navpanes=0"
              title="Meta Minds unpaid internship agreement"
            />
          </div>
          <div className="intern-agreement-form">
            <h3>Intern electronic acceptance</h3>
            <div className="intern-agreement-readonly-grid">
              <label><span>Full name *</span><input readOnly value={fullName} /></label>
              <label><span>Email *</span><input readOnly value={form.email} /></label>
              <label><span>Mobile *</span><input readOnly value={form.phone} /></label>
              <label><span>Position *</span><input readOnly value={form.position || "Intern"} /></label>
              <label><span>Department *</span><input readOnly value={form.department} /></label>
              <label><span>Internship start date *</span><input readOnly value={form.proposedJoiningDate} /></label>
              <label className="full-width"><span>Reporting manager / mentor</span><input readOnly value={form.internReportingManager || "Assigned by HR"} /></label>
            </div>
            <div className="intern-agreement-checks">
              <label>
                <input type="checkbox" checked={form.internAgreementRead} onChange={(event) => onUpdate("internAgreementRead", event.target.checked)} />
                <span>I have read and understood the complete agreement. *</span>
              </label>
              <label>
                <input type="checkbox" checked={form.internAgreementTerms} onChange={(event) => onUpdate("internAgreementTerms", event.target.checked)} />
                <span>I agree to the terms and conditions of the Meta Minds unpaid internship agreement. *</span>
              </label>
              <label>
                <input type="checkbox" checked={form.internAgreementTruth} onChange={(event) => onUpdate("internAgreementTruth", event.target.checked)} />
                <span>I confirm that the information provided by me is true and correct. *</span>
              </label>
            </div>
            <label className="intern-agreement-legal-name">
              <span>Type your full legal name to accept *</span>
              <input
                value={form.internAgreementLegalName}
                onChange={(event) => onUpdate("internAgreementLegalName", event.target.value)}
                placeholder="Full legal name"
              />
            </label>
            <button type="button" className="intern-agreement-submit" disabled={!canAccept} onClick={onAccept}>
              <ShieldCheck size={17} /> I Agree &amp; Accept
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}

export interface RegisterProps {
  inviteToken: string;
  onBack: () => void;
  onSubmitted: (submission: {
    reference: string;
    email: string;
    fullName: string;
    position: string;
    emailQueued: boolean;
  }) => void;
}

export function Register({ inviteToken, onBack, onSubmitted }: RegisterProps) {
  const [step, setStep] = useState(1);
  const [form, setForm] = useState({
    firstName: "",
    lastName: "",
    phone: "",
    bloodGroup: "",
    houseNumber: "",
    street: "",
    locality: "",
    city: "",
    district: "",
    state: "",
    pincode: "",
    emergencyName: "",
    emergencyRelationship: "",
    emergencyPhone: "",
    photoUrl: "",
    email: "",
    employmentType: "employee",
    experienceLevel: "",
    experienceYears: "",
    experienceMonths: "",
    position: "",
    department: "",
    workMode: "hybrid",
    proposedJoiningDate: "",
    discussedSalary: "",
    education: "",
    password: "",
    confirmPassword: "",
    privacyAcknowledged: false,
    internDesignation: "",
    internReportingManager: "",
    internAgreementAccepted: false,
    internAgreementRead: false,
    internAgreementTerms: false,
    internAgreementTruth: false,
    internAgreementLegalName: "",
    internSignatureDataUrl: "",
  });
  const [documents, setDocuments] = useState<Record<ApplicationDocumentType, UploadedDoc | null>>({
    education10thDoc: null,
    educationInterDoc: null,
    educationHigherDoc: null,
    educationPgDoc: null,
    panFront: null,
    panBack: null,
    aadharFront: null,
    aadharBack: null,
    experienceLetter: null,
    paySlip: null,
    offerLetter: null,
  });
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [internAgreementOpen, setInternAgreementOpen] = useState(false);
  const selectedEducationDocuments: ApplicationDocumentType[] =
    EDUCATION_LEVELS.find((level) => level.value === form.education)?.documents ?? [];
  const requiredDocumentSpecs = DOCUMENT_SPECS.filter((spec) =>
    (spec.group === "education" && selectedEducationDocuments.includes(spec.key))
    || (spec.group === "identity")
    || (spec.group === "experience"
      && form.employmentType === "employee"
      && form.experienceLevel === "experienced")
  );

  const passwordStrength = useMemo(() => {
    const pwd = form.password;
    const hasMinLength = pwd.length >= 12;
    const hasCapital = /[A-Z]/.test(pwd);
    const hasNumber = /[0-9]/.test(pwd);
    const hasSpecial = /[^A-Za-z0-9]/.test(pwd);

    let passedCount = 0;
    if (hasMinLength) passedCount++;
    if (hasCapital) passedCount++;
    if (hasNumber) passedCount++;
    if (hasSpecial) passedCount++;

    let label = "Enter password";
    let color = "#94a3b8";
    let level = 0;

    if (pwd.length > 0) {
      if (passedCount <= 1) {
        label = "Weak";
        color = "#ef4444";
        level = 1;
      } else if (passedCount === 2) {
        label = "Fair";
        color = "#f59e0b";
        level = 2;
      } else if (passedCount === 3) {
        label = "Good";
        color = "#3b82f6";
        level = 3;
      } else {
        label = "Strong password";
        color = "#10b981";
        level = 4;
      }
    }

    return {
      hasMinLength,
      hasCapital,
      hasNumber,
      hasSpecial,
      passedCount,
      label,
      color,
      level,
    };
  }, [form.password]);

  const [emailCode, setEmailCode] = useState("");
  const [emailSent, setEmailSent] = useState(false);
  const [emailVerified, setEmailVerified] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [emailConfigured, setEmailConfigured] = useState<boolean | null>(null);
  const [emailConfigurationMessage, setEmailConfigurationMessage] = useState("");
  const [invitation, setInvitation] = useState<{ email: string; fullName: string; expiresAt: string } | null>(null);
  const [invitationChecked, setInvitationChecked] = useState(false);
  const [invitationError, setInvitationError] = useState("");

  useEffect(() => {
    api<{ emailConfigured: boolean; emailConfigurationMessage: string }>("/api/health")
      .then(({ emailConfigured: configured, emailConfigurationMessage: message }) => {
        setEmailConfigured(configured);
        setEmailConfigurationMessage(message);
      })
      .catch((caught) => {
        setEmailConfigured(false);
        setError(caught instanceof Error ? caught.message : "Contact verification services could not be checked.");
      });
  }, []);

  useEffect(() => {
    let cancelled = false;
    setInvitationChecked(false);
    setInvitation(null);
    setInvitationError("");
    api<{ email: string; fullName: string; expiresAt: string }>("/api/application-invitations/validate", {
      method: "POST",
      body: JSON.stringify({ invitationToken: inviteToken }),
    }).then((result) => {
      if (cancelled) return;
      setInvitation(result);
      setInvitationChecked(true);
      const [firstName = "", ...lastNames] = result.fullName.trim().split(/\s+/);
      setForm((current) => ({
        ...current,
        firstName,
        lastName: lastNames.join(" "),
        email: result.email,
      }));
    }).catch((caught) => {
      try {
        window.sessionStorage.removeItem("metaminds-candidate-invite");
      } catch {
        // Ignore storage restrictions.
      }
      if (!cancelled) {
        setInvitationError(caught instanceof Error ? caught.message : "This invitation could not be verified.");
        setInvitationChecked(true);
      }
    });
    return () => { cancelled = true; };
  }, [inviteToken]);

  function update(key: keyof typeof form, value: string | boolean) {
    const agreementFields = new Set([
      "position",
      "department",
      "proposedJoiningDate",
      "internReportingManager",
      "internDesignation",
    ]);
    setForm((current) => ({
      ...current,
      [key]: value,
      ...(agreementFields.has(key) && current.internAgreementAccepted
        ? { internAgreementAccepted: false }
        : {}),
    }));
  }

  function changeEmploymentType(value: string) {
    setForm((current) => ({
      ...current,
      employmentType: value,
      experienceLevel: "",
      experienceYears: "",
      experienceMonths: "",
    }));
    if (value === "intern") {
      setDocuments((current) => ({
        ...current,
        experienceLetter: null,
        paySlip: null,
      }));
    }
  }

  function updateEducation(value: string) {
    update("education", value);
    const requiredEducationDocuments = new Set(
      EDUCATION_LEVELS.find((level) => level.value === value)?.documents ?? [],
    );
    setDocuments((current) => ({
      ...current,
      education10thDoc: requiredEducationDocuments.has("education10thDoc") ? current.education10thDoc : null,
      educationInterDoc: requiredEducationDocuments.has("educationInterDoc") ? current.educationInterDoc : null,
      educationHigherDoc: requiredEducationDocuments.has("educationHigherDoc") ? current.educationHigherDoc : null,
      educationPgDoc: requiredEducationDocuments.has("educationPgDoc") ? current.educationPgDoc : null,
    }));
  }

  function acceptInternAgreement() {
    const fullName = `${form.firstName} ${form.lastName}`.trim();
    if (
      !form.internAgreementRead
      || !form.internAgreementTerms
      || !form.internAgreementTruth
      || form.internAgreementLegalName.trim().toLowerCase() !== fullName.toLowerCase()
    ) {
      setError("Type your full legal name exactly as shown to accept the agreement.");
      return;
    }
    setForm((current) => ({ ...current, internAgreementAccepted: true }));
    setInternAgreementOpen(false);
    setError("");
  }

  const [showCamera, setShowCamera] = useState(false);
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null);
  const [cameraError, setCameraError] = useState("");
  const [cameraReady, setCameraReady] = useState(false);
  const cameraVideoRef = useRef<HTMLVideoElement>(null);
  const mobileCameraInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!showCamera || !cameraStream || !cameraVideoRef.current) return;
    const video = cameraVideoRef.current;
    video.srcObject = cameraStream;
    void video.play().catch(() => setCameraError("The camera preview could not start. Check browser camera permission."));
    return () => { video.srcObject = null; };
  }, [showCamera, cameraStream]);

  useEffect(() => () => {
    cameraStream?.getTracks().forEach((track) => track.stop());
  }, [cameraStream]);

  async function openRegistrationCamera() {
    setCameraError("");
    setCameraReady(false);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError(!window.isSecureContext
        ? "Camera access requires HTTPS or localhost. On mobile browsers without live stream access, use your device camera below."
        : "Live browser camera preview is unavailable here. Tap Use device camera below to take your headshot.");
      setShowCamera(true);
      return;
    }
    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: "user" }, width: { ideal: 1280 }, height: { ideal: 960 } },
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: "user" },
        });
      }
      setCameraStream(stream);
      setShowCamera(true);
    } catch (caught) {
      const name = caught instanceof DOMException ? caught.name : "";
      setCameraError(name === "NotAllowedError"
        ? "Live browser camera permission was denied. Allow camera access or tap Use device camera below."
        : name === "NotFoundError"
          ? "No live browser camera was detected. Tap Use device camera below or try again."
          : "Unable to open the live browser camera. Close other apps using the camera or tap Use device camera below.");
      setShowCamera(true);
    }
  }

  function handleMobileCameraCapture(file?: File) {
    if (!file) return;
    setCameraError("");
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        let scale = Math.min(1, 960 / Math.max(img.width || 1, img.height || 1));
        let quality = 0.85;
        let dataUrl = "";
        for (let attempt = 0; attempt < 4; attempt += 1) {
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          const ctx = canvas.getContext("2d");
          if (!ctx) break;
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          dataUrl = canvas.toDataURL("image/jpeg", quality);
          if (Math.ceil((dataUrl.length * 3) / 4) <= 2 * 1024 * 1024) break;
          scale *= 0.75;
          quality = Math.max(0.6, quality - 0.1);
        }
        if (dataUrl) {
          update("photoUrl", dataUrl);
          closeRegistrationCamera();
        } else {
          setCameraError("Unable to process captured photo. Please try again.");
        }
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      setCameraError("Selected image could not be loaded. Capture a clear photo with your camera.");
    };
    img.src = objectUrl;
  }

  function closeRegistrationCamera() {
    cameraStream?.getTracks().forEach((track) => track.stop());
    setCameraStream(null);
    setShowCamera(false);
    setCameraError("");
    setCameraReady(false);
  }

  function captureRegistrationPhoto() {
    const video = cameraVideoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) {
      setCameraError("Camera is not ready yet. Please wait a moment and try again.");
      return;
    }
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext("2d");
    if (!context) {
      setCameraError("Unable to capture the photo. Please try again.");
      return;
    }
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    const photo = canvas.toDataURL("image/jpeg", 0.88);
    const sizeInBytes = Math.ceil((photo.length * 3) / 4);
    if (sizeInBytes > 2 * 1024 * 1024) {
      setCameraError("Captured photo is larger than 2 MB. Move closer to the camera and try again.");
      return;
    }
    update("photoUrl", photo);
    closeRegistrationCamera();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      if (step === 1) {
        if (!form.firstName.trim() || !form.lastName.trim()) {
          throw new Error("Please enter your legal first name and last name.");
        }
        if (!form.photoUrl) {
          throw new Error("Open the camera and capture your profile headshot before continuing.");
        }
        if (!form.phone.trim()) {
          throw new Error("Please enter your mobile phone number.");
        }
        if (!form.bloodGroup) throw new Error("Please select your blood group.");
        const addressParts = [
          form.houseNumber,
          form.street,
          form.locality,
          form.city,
          form.district,
          form.state,
          form.pincode,
        ];
        if (addressParts.some((part) => !part.trim())) {
          throw new Error("Please complete all required residential address fields.");
        }
        if (!/^\d{6}$/.test(form.pincode.trim())) {
          throw new Error("Enter a valid 6-digit pincode.");
        }
        if (!form.emergencyName.trim() || !form.emergencyRelationship.trim() || !form.emergencyPhone.trim()) {
          throw new Error("Please complete all emergency contact details.");
        }
        const normDigits = (v: string) => {
          const d = v.replace(/\D/g, "");
          return d.length > 10 ? d.slice(-10) : d;
        };
        const pDigits = normDigits(form.phone);
        const epDigits = normDigits(form.emergencyPhone);
        if (pDigits && epDigits && pDigits === epDigits) {
          throw new Error("Emergency contact phone number cannot match your personal mobile number.");
        }
        await api("/api/applications/verification/start", {
          method: "POST",
          body: JSON.stringify({ firstName: form.firstName, lastName: form.lastName, invitationToken: inviteToken }),
        });
        setStatusMessage("");
        setStep(2);
        return;
      }
      if (step === 2) {
        if (!emailVerified) {
          throw new Error("Verify your email address before continuing.");
        }
        setStatusMessage("");
        setStep(3);
        return;
      }
      if (step === 3) {
        if (!form.position.trim()) throw new Error("Please specify your position / role.");
        if (!form.department.trim()) throw new Error("Please specify your department or practice area.");
        if (form.employmentType === "employee") {
          if (!["fresher", "experienced"].includes(form.experienceLevel)) {
            throw new Error("Please select whether you are a fresher or experienced.");
          }
          if (form.experienceLevel === "experienced") {
            const years = Number(form.experienceYears);
            const months = Number(form.experienceMonths);
            if (
              !Number.isInteger(years) || years < 0 || years > 50
              || !Number.isInteger(months) || months < 0 || months > 11
              || (years === 0 && months === 0)
            ) {
              throw new Error("Enter valid experience as years and months, totaling at least one month.");
            }
          }
        }
        if (form.employmentType === "intern") {
          if (!form.internDesignation.trim()) throw new Error("Please select your internship designation.");
          if (!form.proposedJoiningDate) throw new Error("Please select your internship start date.");
          if (!form.internReportingManager.trim()) throw new Error("Please enter your reporting manager or mentor.");
          if (!form.internAgreementAccepted) throw new Error("Read and accept the internship agreement before continuing.");
          if (!form.internSignatureDataUrl) throw new Error("Upload or draw your signature before continuing.");
        }
        // Discussed salary validation temporarily commented out while payroll settings are paused.
        // if (!form.discussedSalary.trim()) throw new Error("Please provide your discussed salary.");
        if (form.password.length < 12) throw new Error("Password must be at least 12 characters.");
        if (!/[A-Z]/.test(form.password)) throw new Error("Password must include at least one capital letter (A-Z).");
        if (!/[0-9]/.test(form.password)) throw new Error("Password must include at least one number (0-9).");
        if (!/[^A-Za-z0-9]/.test(form.password)) throw new Error("Password must include at least one special character (!@#$%^&*...).");
        if (form.password !== form.confirmPassword) throw new Error("The passwords do not match.");
        setStatusMessage("");
        setStep(4);
        return;
      }
      if (step === 4) {
        const missingDocs = requiredDocumentSpecs
          .filter((spec) => !documents[spec.key])
          .map((spec) => spec.label);
        if (missingDocs.length > 0) {
          throw new Error(`Please upload all required documents: ${missingDocs.join(", ")}.`);
        }
        if (!form.privacyAcknowledged) {
          throw new Error("Please acknowledge the application privacy notice before submitting.");
        }
        setStatusMessage("");
        setStep(5);
        return;
      }
      const result = await api<{ reference: string; confirmationEmailQueued: boolean; fullName?: string; email?: string; position?: string }>("/api/applications", {
        method: "POST",
        body: JSON.stringify({
          firstName: form.firstName,
          lastName: form.lastName,
          phone: form.phone,
          address: [
            form.houseNumber,
            form.street,
            form.locality,
            form.city,
            form.district,
            form.state,
            form.pincode,
          ].map((part) => part.trim()).join(", "),
          emergencyName: form.emergencyName,
          emergencyRelationship: form.emergencyRelationship,
          emergencyPhone: form.emergencyPhone,
          employmentType: form.employmentType,
          bloodGroup: form.bloodGroup,
          experienceLevel: form.employmentType === "employee" ? form.experienceLevel : undefined,
          experienceYears: form.experienceLevel === "experienced" ? Number(form.experienceYears) : undefined,
          experienceMonths: form.experienceLevel === "experienced" ? Number(form.experienceMonths) : undefined,
          position: form.position,
          department: form.department,
          workMode: form.workMode,
          proposedJoiningDate: form.proposedJoiningDate || new Date().toISOString().slice(0, 10),
          discussedSalary: form.discussedSalary,
          education: form.education,
          privacyAcknowledged: form.privacyAcknowledged,
          password: form.password,
          photoUrl: form.photoUrl || undefined,
          internProfile: form.employmentType === "intern"
            ? {
                experienceLevel: "fresher",
                designation: form.internDesignation,
                reportingManager: form.internReportingManager,
                signatureDataUrl: form.internSignatureDataUrl,
                agreement: {
                  readComplete: form.internAgreementRead,
                  agreeTerms: form.internAgreementTerms,
                  trueInformation: form.internAgreementTruth,
                  legalName: form.internAgreementLegalName,
                },
              }
            : undefined,
          ...documents,
        }),
      });
      onSubmitted({
        reference: result.reference,
        email: form.email,
        fullName: `${form.firstName} ${form.lastName}`.trim(),
        position: form.position,
        emailQueued: result.confirmationEmailQueued,
      });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to submit your application.");
    } finally {
      setBusy(false);
    }
  }

  async function sendOtp() {
    if (emailConfigured === false) {
      setError(emailConfigurationMessage || "Email verification is unavailable until the company mail provider is configured.");
      return;
    }
    setError("");
    setStatusMessage("");
    setBusy(true);
    try {
      const result = await api<{ destination: string; expiresInMinutes: number }>(
        "/api/applications/verification/email/send",
        { method: "POST", body: JSON.stringify({ email: form.email }) },
      );
      setEmailSent(true);
      setEmailVerified(false);
      setEmailCode("");
      setStatusMessage(`A verification email was sent to ${result.destination}. The code expires in ${result.expiresInMinutes} minutes.`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to send the email verification code.");
    } finally {
      setBusy(false);
    }
  }

  async function verifyOtp() {
    setError("");
    setStatusMessage("");
    setBusy(true);
    try {
      const result = await api<{ verified: boolean }>("/api/applications/verification/email/verify", {
        method: "POST",
        body: JSON.stringify({ code: emailCode }),
      });
      setEmailVerified(result.verified);
      setStatusMessage("Email address verified successfully.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to verify the email code.");
    } finally {
      setBusy(false);
    }
  }

  const stepNames = [
    "Personal Profile",
    "Email Verification",
    "Role & Setup",
    "Education & Documents",
    "Preview & Submit",
  ];

  if (!invitationChecked || !invitation) {
    const expiredOrRevoked = /invalid|expired|revoked|removed|already used|no longer available/i.test(invitationError);
    return (
      <main className="application-shell">
        <div className="application-top">
          <BrandMark />
          <button className="text-button" type="button" onClick={onBack}>Back to sign in</button>
        </div>
        <section className="application-card">
          <div className="application-heading">
            <span className="round-icon"><BriefcaseBusiness size={20} /></span>
            <div>
              <p className="eyebrow">METAMINDS PVT. LTD. · EMPLOYEE ONBOARDING</p>
              <h1>
                {!invitationChecked
                  ? "Verifying invitation"
                  : expiredOrRevoked
                  ? "Registration link expired or revoked"
                  : "Unable to verify invitation"}
              </h1>
              <p>
                {!invitationChecked
                  ? "Checking that this private registration link is still active."
                  : expiredOrRevoked
                  ? "Your registration link has expired or is no longer active. Please contact HR for a new invitation."
                  : invitationError}
              </p>
            </div>
          </div>
          {!invitationChecked ? (
            <div className="notice notice-success" role="status">
              <span>Verifying your invitation…</span>
            </div>
          ) : (
            <Button
              type="button"
              variant="secondary"
              onClick={expiredOrRevoked ? onBack : () => window.location.reload()}
              style={{ marginTop: "18px" }}
            >
              {expiredOrRevoked ? "Back to sign in" : "Try again"}
            </Button>
          )}
        </section>
      </main>
    );
  }

  return (
    <main className="application-shell">
      <div className="application-top"><BrandMark /><button className="text-button" onClick={onBack}>Back to sign in</button></div>
      <section className="application-card">
        <div className="application-heading">
          <span className="round-icon"><BriefcaseBusiness size={20} /></span>
          <div>
            <p className="eyebrow">METAMINDS PVT. LTD. · EMPLOYEE ONBOARDING</p>
            <h1>Employee Application</h1>
            <p>Complete the onboarding application HR invited you to. Applications are reviewed by HR.</p>
          </div>
        </div>
        {invitation ? (
          <div className="notice notice-success" role="status">
            <ShieldCheck size={17} />
            <span>Invitation verified for <strong>{invitation.email}</strong>. This link expires {new Date(invitation.expiresAt).toLocaleString()} and can only be used once.</span>
          </div>
        ) : (
          <div className="notice notice-warning" role={error ? "alert" : "status"}>
            <ShieldCheck size={17} />
            <span>{error || "Checking your private registration invitation…"}</span>
          </div>
        )}

        <div className="step-indicator" role="list" aria-label={`Application progress: step ${step} of ${stepNames.length}`}>
          {stepNames.map((name, index) => {
            const itemStep = index + 1;
            return (
              <Fragment key={name}>
                <div
                  className={`step-item ${step === itemStep ? "step-active" : step > itemStep ? "step-complete" : ""}`}
                  role="listitem"
                  aria-label={name}
                  aria-current={step === itemStep ? "step" : undefined}
                >
                  <span className="step-number">{step > itemStep ? <Check size={15} /> : itemStep}</span>
                  <span className="step-copy">
                    <small>STEP {String(itemStep).padStart(2, "0")}</small>
                    <strong>{name}</strong>
                  </span>
                </div>
              </Fragment>
            );
          })}
        </div>
        <p className="step-mobile-caption" aria-hidden="true">
          <span>STEP {String(step).padStart(2, "0")} / {String(stepNames.length).padStart(2, "0")}</span>
          {stepNames[step - 1]}
        </p>

        <form onSubmit={submit} className="form-grid">
          {step === 1 && (
            <>
              <label>
                <span>Legal First Name <b>*</b></span>
                <input required minLength={1} maxLength={60} autoComplete="given-name" value={form.firstName} onChange={(event) => update("firstName", event.target.value)} placeholder="e.g. Rahul" />
              </label>
              <label>
                <span>Legal Last Name <b>*</b></span>
                <input required minLength={1} maxLength={60} autoComplete="family-name" value={form.lastName} onChange={(event) => update("lastName", event.target.value)} placeholder="e.g. Sharma" />
              </label>
              <label className="full-width">
                <span>Contact Phone / Mobile Number <b>*</b></span>
                <input required type="tel" minLength={10} maxLength={20} autoComplete="tel" value={form.phone} onChange={(event) => update("phone", event.target.value)} placeholder="e.g. +91 98765 43210" />
                <small className="field-help">Your primary mobile number for employment communications and WhatsApp notices.</small>
              </label>
              <label>
                <span>Blood Group <b>*</b></span>
                <select required value={form.bloodGroup} onChange={(event) => update("bloodGroup", event.target.value)}>
                  <option value="">Select blood group</option>
                  {["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"].map((group) => (
                    <option key={group} value={group}>{group}</option>
                  ))}
                </select>
              </label>
              <section className="full-width address-details-section" aria-labelledby="registration-address-heading">
                <h3 id="registration-address-heading" className="doc-section-heading">Address Details</h3>
                <div className="address-details-grid">
                  <label>
                    <span>Door / House Number <b>*</b></span>
                    <input
                      required
                      maxLength={60}
                      autoComplete="address-line1"
                      value={form.houseNumber}
                      onChange={(event) => update("houseNumber", event.target.value)}
                      placeholder="Door / house number"
                    />
                  </label>
                  <label>
                    <span>Street <b>*</b></span>
                    <input
                      required
                      maxLength={100}
                      autoComplete="address-line2"
                      value={form.street}
                      onChange={(event) => update("street", event.target.value)}
                      placeholder="Street"
                    />
                  </label>
                  <label>
                    <span>Area / Locality <b>*</b></span>
                    <input
                      required
                      maxLength={100}
                      autoComplete="address-level3"
                      value={form.locality}
                      onChange={(event) => update("locality", event.target.value)}
                      placeholder="Area / locality"
                    />
                  </label>
                  <label>
                    <span>City <b>*</b></span>
                    <input
                      required
                      maxLength={60}
                      autoComplete="address-level2"
                      value={form.city}
                      onChange={(event) => update("city", event.target.value)}
                      placeholder="City"
                    />
                  </label>
                  <label>
                    <span>District <b>*</b></span>
                    <input
                      required
                      maxLength={60}
                      value={form.district}
                      onChange={(event) => update("district", event.target.value)}
                      placeholder="District"
                    />
                  </label>
                  <label>
                    <span>State <b>*</b></span>
                    <input
                      required
                      maxLength={60}
                      autoComplete="address-level1"
                      value={form.state}
                      onChange={(event) => update("state", event.target.value)}
                      placeholder="State"
                    />
                  </label>
                  <label className="address-pincode">
                    <span>Pincode <b>*</b></span>
                    <input
                      required
                      inputMode="numeric"
                      pattern="[0-9]{6}"
                      maxLength={6}
                      autoComplete="postal-code"
                      value={form.pincode}
                      onChange={(event) => update("pincode", event.target.value.replace(/\D/g, "").slice(0, 6))}
                      placeholder="Pincode"
                    />
                  </label>
                </div>
              </section>

              <div className="full-width" style={{ marginTop: 4 }}>
                <h3 className="doc-section-heading">Emergency Contact Details</h3>
              </div>

              <label>
                <span>Emergency Contact Name <b>*</b></span>
                <input
                  required
                  minLength={2}
                  maxLength={120}
                  value={form.emergencyName}
                  onChange={(event) => update("emergencyName", event.target.value)}
                  placeholder="e.g. Suresh Sharma"
                />
              </label>
              <label>
                <span>Relationship <b>*</b></span>
                <input
                  required
                  minLength={2}
                  maxLength={60}
                  value={form.emergencyRelationship}
                  onChange={(event) => update("emergencyRelationship", event.target.value)}
                  placeholder="e.g. Father, Mother, Spouse"
                />
              </label>
              <label className="full-width">
                <span>Emergency Contact Phone <b>*</b></span>
                <input
                  required
                  type="tel"
                  minLength={10}
                  maxLength={20}
                  value={form.emergencyPhone}
                  onChange={(event) => update("emergencyPhone", event.target.value)}
                  placeholder="e.g. +91 98765 43211"
                />
              </label>
              <div
                className={`photo-card-box full-width ${form.photoUrl ? "photo-card-filled" : ""}`}
              >
                <div className="photo-card-head">
                  <span className="photo-field-label">Profile Photograph (Headshot) <b>*</b></span>
                  <p className="photo-field-desc">Open your camera and capture a live passport-style headshot. After approval, you can change it from your Profile.</p>
                </div>

                <div className="photo-card-body">
                  <div
                    className="photo-avatar-wrap"
                    title="Employee profile photograph"
                  >
                    {form.photoUrl ? (
                      <img src={form.photoUrl} alt="Applicant headshot preview" className="photo-avatar-img" />
                    ) : (
                      <div className="photo-avatar-placeholder">
                        <UserRound size={36} className="photo-avatar-icon" />
                      </div>
                    )}
                    <button
                      type="button"
                      className="photo-avatar-badge"
                      aria-label={form.photoUrl ? "Retake photo" : "Open camera"}
                      title={form.photoUrl ? "Retake photo" : "Open camera"}
                      onClick={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        void openRegistrationCamera();
                      }}
                    >
                      <Camera size={13} />
                    </button>
                  </div>

                  <div className="photo-meta-col">
                    <div className="photo-action-buttons">
                      <Button
                        type="button"
                        variant="secondary"
                        className="photo-upload-btn"
                        onClick={openRegistrationCamera}
                      >
                        <Camera size={14} />
                        {form.photoUrl ? "Retake photo" : "Open camera"}
                      </Button>
                    </div>
                    {showCamera && (
                      <div className="registration-camera-panel" style={{ marginTop: 12, width: "min(100%, 420px)" }}>
                        {cameraError ? (
                          <p role="alert" className="field-help" style={{ color: "#b42318", marginBottom: 8 }}>{cameraError}</p>
                        ) : (
                          <video
                            ref={cameraVideoRef}
                            autoPlay
                            muted
                            playsInline
                            aria-label="Live registration photo camera preview"
                            onCanPlay={(event) => {
                              const video = event.currentTarget;
                              setCameraReady(video.videoWidth > 0 && video.videoHeight > 0);
                            }}
                            style={{ display: "block", width: "100%", maxHeight: 320, objectFit: "cover", borderRadius: 12, background: "#111" }}
                          />
                        )}
                        <div className="photo-action-buttons" style={{ marginTop: 8 }}>
                          {cameraStream && (
                            <Button type="button" variant="primary" disabled={!cameraReady} onClick={captureRegistrationPhoto}>
                              <Camera size={14} /> Capture photo
                            </Button>
                          )}
                          {cameraError && (
                            <>
                              <input
                                ref={mobileCameraInputRef}
                                type="file"
                                accept="image/*"
                                capture="user"
                                style={{ display: "none" }}
                                onChange={(event) => {
                                  const file = event.target.files?.[0];
                                  event.target.value = "";
                                  handleMobileCameraCapture(file);
                                }}
                              />
                              <Button
                                type="button"
                                variant="primary"
                                onClick={() => mobileCameraInputRef.current?.click()}
                              >
                                <Camera size={14} /> Use device camera
                              </Button>
                            </>
                          )}
                          <Button type="button" variant="quiet" onClick={closeRegistrationCamera}>
                            <X size={14} /> Close camera
                          </Button>
                        </div>
                      </div>
                    )}
                    <div className="photo-guidelines">
                      <span>Live camera capture</span>
                      <span aria-hidden="true">•</span>
                      <span>Passport headshot recommended</span>
                      <span aria-hidden="true">•</span>
                      <span>Editable later in Profile</span>
                    </div>
                  </div>
                </div>
              </div>
              <div className="privacy-note full-width"><ShieldCheck size={19} /><span>Legal name and mobile contact are verified before account provisioning. Next, we will verify your work email address.</span></div>
            </>
          )}

          {step === 2 && (
            <div className="verification-grid full-width">
              {emailConfigured === false && <div className="notice notice-warning full-width"><ShieldCheck size={17} /><span>Email verification is unavailable. {emailConfigurationMessage || "The company administrator must configure the mail provider before a code can be sent."}</span></div>}
              <section className={`verification-card ${emailVerified ? "verification-success" : ""}`}>
                <div className="verification-heading"><span className="verification-icon"><Mail size={19} /></span><span><strong>Email Address Verification</strong><small>We will send a six-character verification code to your inbox.</small></span>{emailVerified && <span className="verification-badge"><Check size={14} /> Verified</span>}</div>
                <label><span>Invited Email <b>*</b></span><input required readOnly maxLength={254} type="email" autoComplete="email" value={form.email} placeholder="Loading invitation…" /></label>
                <Button type="button" variant="secondary" disabled={busy || emailConfigured === false || !form.email.trim()} onClick={() => void sendOtp()}>{emailSent ? "Resend verification code" : "Send verification code"}</Button>
                {emailSent && !emailVerified && <div className="otp-entry"><label><span>Email verification code</span><input aria-label="Email verification code" required minLength={6} maxLength={6} autoComplete="one-time-code" value={emailCode} onChange={(event) => setEmailCode(event.target.value.toUpperCase())} placeholder="6-character code" /></label><Button type="button" disabled={busy || emailCode.length !== 6} onClick={() => void verifyOtp()}>Verify email</Button></div>}
              </section>
              <div className="privacy-note"><ShieldCheck size={19} /><span>Email confirmation guarantees you receive your approved employee ID and credential notices.</span></div>
            </div>
          )}

          {step === 3 && (
            <>
              <label>
                <span>Employment Category <b>*</b></span>
                <select value={form.employmentType} onChange={(event) => changeEmploymentType(event.target.value)}>
                  <option value="employee">Full-Time Employee</option>
                  <option value="intern">Internship</option>
                </select>
              </label>
              {form.employmentType === "employee" && (
                <>
                  <label>
                    <span>Are you a fresher or experienced? <b>*</b></span>
                    <select
                      required
                      value={form.experienceLevel}
                      onChange={(event) => {
                        update("experienceLevel", event.target.value);
                        if (event.target.value !== "experienced") {
                          update("experienceYears", "");
                          update("experienceMonths", "");
                          setDocuments((current) => ({ ...current, experienceLetter: null, paySlip: null }));
                        }
                      }}
                    >
                      <option value="">Select experience level</option>
                      <option value="fresher">Fresher</option>
                      <option value="experienced">Experienced</option>
                    </select>
                  </label>
                  {form.experienceLevel === "experienced" && (
                    <>
                      <label>
                        <span>Years of experience <b>*</b></span>
                        <input
                          required
                          type="number"
                          min={0}
                          max={50}
                          step={1}
                          value={form.experienceYears}
                          onChange={(event) => update("experienceYears", event.target.value)}
                        />
                      </label>
                      <label>
                        <span>Months of experience <b>*</b></span>
                        <input
                          required
                          type="number"
                          min={0}
                          max={11}
                          step={1}
                          value={form.experienceMonths}
                          onChange={(event) => update("experienceMonths", event.target.value)}
                        />
                      </label>
                    </>
                  )}
                </>
              )}
              <label>
                <span>Position / Designation <b>*</b></span>
                {form.employmentType === "intern" ? (
                  <select required value={form.position} onChange={(event) => update("position", event.target.value)}>
                    <option value="">Select position</option>
                    <option value="Intern">Intern</option>
                  </select>
                ) : (
                  <input required maxLength={120} value={form.position} onChange={(event) => update("position", event.target.value)} placeholder="e.g. Senior Frontend Engineer" />
                )}
              </label>
              <label>
                <span>Department or Practice Area <b>*</b></span>
                {form.employmentType === "intern" ? (
                  <select required value={form.department} onChange={(event) => update("department", event.target.value)}>
                    <option value="">Select department</option>
                    {["IT", "Engineering", "Marketing", "Sales", "HR", "Finance", "Operations"].map((department) => (
                      <option key={department} value={department}>{department}</option>
                    ))}
                  </select>
                ) : (
                  <input required maxLength={100} value={form.department} onChange={(event) => update("department", event.target.value)} placeholder="e.g. Engineering, Product Design, Operations" />
                )}
              </label>
              {form.employmentType === "intern" && (
                <>
                  <label>
                    <span>Internship Designation <b>*</b></span>
                    <select required value={form.internDesignation} onChange={(event) => update("internDesignation", event.target.value)}>
                      <option value="">Choose designation</option>
                      {[
                        "HR",
                        "Manager",
                        "HR",
                        "Frontend TL",
                        "Frontend Employee",
                        "Frontend Intern",
                        "Backend TL",
                        "Backend Employee",
                        "Backend Intern",
                      ].map((designation) => (
                        <option key={designation} value={designation}>{designation}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span>Internship Start Date <b>*</b></span>
                    <input required type="date" value={form.proposedJoiningDate} onChange={(event) => update("proposedJoiningDate", event.target.value)} />
                  </label>
                  <label>
                    <span>Reporting Manager / Mentor <b>*</b></span>
                    <input required maxLength={120} value={form.internReportingManager} onChange={(event) => update("internReportingManager", event.target.value)} placeholder="Assigned by HR" />
                  </label>
                  <div className="full-width intern-agreement-card">
                    <div>
                      <ShieldCheck size={20} />
                      <span>
                        <strong>Internship agreement acceptance</strong>
                        <small>Read the complete PDF and complete the electronic acceptance form.</small>
                      </span>
                    </div>
                    <Button type="button" variant={form.internAgreementAccepted ? "secondary" : "primary"} onClick={() => setInternAgreementOpen(true)}>
                      {form.internAgreementAccepted ? <Check size={15} /> : <FileText size={15} />}
                      {form.internAgreementAccepted ? "Agreement accepted" : "Read & accept agreement"}
                    </Button>
                  </div>
                  <div className="full-width intern-signature-section">
                    <div>
                      <strong>Signature <b>*</b></strong>
                      <p>Draw your signature or upload a clear signature image.</p>
                    </div>
                    <SignatureCapture value={form.internSignatureDataUrl} onChange={(value) => update("internSignatureDataUrl", value)} onError={setError} />
                  </div>
                </>
              )}
              <label className="full-width">
                <span>Preferred Work Mode</span>
                <select value={form.workMode || "hybrid"} onChange={(event) => update("workMode", event.target.value)}>
                  <option value="hybrid">Hybrid (Office & Remote)</option>
                  <option value="onsite">On-site (Hyderabad HQ)</option>
                  <option value="remote">Remote (India)</option>
                </select>
              </label>
              {/* Discussed Monthly Salary temporarily commented out while payroll settings are removed.
              <label className="full-width">
                <span>Discussed Monthly Salary (₹ INR) <b>*</b></span>
                <input required maxLength={50} value={form.discussedSalary} onChange={(event) => update("discussedSalary", event.target.value)} placeholder="e.g. ₹60,000 / month or 60000" />
                <small className="field-help">Monthly compensation discussed during the interview for HR review. This does not create a payroll structure or authorize payment.</small>
              </label>
              */}

              {/* Explicit hidden username field with applicant email so browsers never associate position with password */}
              <input
                type="text"
                name="username"
                autoComplete="username"
                value={form.email}
                readOnly
                tabIndex={-1}
                aria-hidden="true"
                style={{ position: "absolute", opacity: 0, pointerEvents: "none", width: 0, height: 0 }}
              />

              <label className="password-input-col">
                <span>Create Portal Password <b>*</b></span>
                <div className="password-field">
                  <input
                    required
                    minLength={12}
                    maxLength={256}
                    type={showPassword ? "text" : "password"}
                    autoComplete="new-password"
                    value={form.password}
                    onChange={(event) => update("password", event.target.value)}
                    placeholder="Min 12 characters"
                  />
                  <button
                    className="password-toggle"
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                  >
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </label>
              <label className="password-input-col">
                <span>Confirm Portal Password <b>*</b></span>
                <div className="password-field">
                  <input
                    required
                    minLength={12}
                    maxLength={256}
                    type={showConfirmPassword ? "text" : "password"}
                    autoComplete="new-password"
                    value={form.confirmPassword}
                    onChange={(event) => update("confirmPassword", event.target.value)}
                    placeholder="Re-enter password"
                  />
                  <button
                    className="password-toggle"
                    aria-label={showConfirmPassword ? "Hide password" : "Show password"}
                    type="button"
                    onClick={() => setShowConfirmPassword((prev) => !prev)}
                  >
                    {showConfirmPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </label>

              <div className="full-width password-strength-box">
                <div className="strength-top-row">
                  <span className="strength-caption">Password Strength:</span>
                  <strong className="strength-badge" style={{ color: passwordStrength.color }}>
                    {form.password ? passwordStrength.label : "Enter password"}
                  </strong>
                </div>
                <div className="strength-bars-track" aria-hidden="true">
                  {[1, 2, 3, 4].map((step) => (
                    <div
                      key={step}
                      className={`strength-bar-pill ${passwordStrength.level >= step ? "pill-filled" : ""}`}
                      style={{ backgroundColor: passwordStrength.level >= step ? passwordStrength.color : "#e2e8f0" }}
                    />
                  ))}
                </div>
                <div className="password-rules-row">
                  <span className={`rule-tag ${passwordStrength.hasSpecial ? "rule-passed" : ""}`}>
                    <Check size={12} /> One Special Character (!@#$%^&*...)
                  </span>
                  <span className={`rule-tag ${passwordStrength.hasCapital ? "rule-passed" : ""}`}>
                    <Check size={12} /> One Capital Letter (A-Z)
                  </span>
                  <span className={`rule-tag ${passwordStrength.hasNumber ? "rule-passed" : ""}`}>
                    <Check size={12} /> Numbers (0-9)
                  </span>
                  <span className={`rule-tag ${passwordStrength.hasMinLength ? "rule-passed" : ""}`}>
                    <Check size={12} /> Min. 12 Characters
                  </span>
                  {form.confirmPassword && (
                    <span className={`rule-tag ${form.password === form.confirmPassword ? "rule-passed" : "rule-failed"}`}>
                      <Check size={12} /> Passwords Match
                    </span>
                  )}
                </div>
              </div>
            </>
          )}

          {step === 4 && (
            <>
              <label className="full-width">
                <span>Highest Educational Qualification <b>*</b></span>
                <select required value={form.education} onChange={(event) => updateEducation(event.target.value)}>
                  <option value="">Select your highest completed education</option>
                  {EDUCATION_LEVELS.map((level) => (
                    <option key={level.value} value={level.value}>{level.value}</option>
                  ))}
                </select>
              </label>
              {form.employmentType === "employee" && form.experienceLevel === "experienced" && (
                <div className="full-width">
                  <h3 className="doc-section-heading">Previous Employment Documents</h3>
                  <div className="doc-grid">
                    {DOCUMENT_SPECS.filter((spec) => spec.group === "experience").map((spec) => (
                      <DocumentUploadBox
                        key={spec.key}
                        id={`doc-${spec.key}`}
                        label={spec.label}
                        helper={spec.helper}
                        icon={spec.icon}
                        value={documents[spec.key]}
                        onChange={(doc) => setDocuments((current) => ({ ...current, [spec.key]: doc }))}
                      />
                    ))}
                  </div>
                </div>
              )}
              <div className="full-width">
                <h3 className="doc-section-heading">Educational Certificates</h3>
                <div className="doc-grid">
                  {DOCUMENT_SPECS.filter((spec) =>
                    spec.group === "education" && selectedEducationDocuments.includes(spec.key)
                  ).map((spec) => (
                    <DocumentUploadBox
                      key={spec.key}
                      id={`doc-${spec.key}`}
                      label={spec.label}
                      helper={spec.helper}
                      icon={spec.icon}
                      value={documents[spec.key]}
                      onChange={(doc) => setDocuments((current) => ({ ...current, [spec.key]: doc }))}
                    />
                  ))}
                </div>
              </div>
              <div className="full-width">
                <h3 className="doc-section-heading">PAN &amp; Aadhaar Verification</h3>
                <div className="doc-grid">
                  {DOCUMENT_SPECS.filter((spec) => spec.group === "identity").map((spec) => (
                    <DocumentUploadBox
                      key={spec.key}
                      id={`doc-${spec.key}`}
                      label={spec.label}
                      helper={spec.helper}
                      icon={spec.icon}
                      value={documents[spec.key]}
                      onChange={(doc) => setDocuments((current) => ({ ...current, [spec.key]: doc }))}
                    />
                  ))}
                </div>
              </div>
              <label className="consent-row full-width">
                <input required type="checkbox" checked={form.privacyAcknowledged} onChange={(event) => update("privacyAcknowledged", event.target.checked)} />
                <span>I confirm that the information and documents in this application are accurate and consent to encrypted verification by HR for onboarding review. <b>*</b></span>
              </label>
            </>
          )}

          {step === 5 && (
            <section className="full-width registration-review">
              <div className="kyc-notice-box">
                <ShieldCheck size={20} aria-hidden="true" />
                <div>
                  <strong>Review your application</strong>
                  <p>Check your details and open each PDF before submitting. Your password is hidden from this preview.</p>
                </div>
              </div>
              <section className="full-width">
                <h3 className="doc-section-heading">Personal and emergency contact details</h3>
                {form.photoUrl && (
                  <img
                    src={form.photoUrl}
                    alt="Registration headshot preview"
                    style={{ width: 96, height: 96, objectFit: "cover", borderRadius: "50%", marginBottom: 12 }}
                  />
                )}
                <dl className="registration-review-grid">
                  <div><dt>Legal name</dt><dd>{`${form.firstName} ${form.lastName}`.trim()}</dd></div>
                  <div><dt>Mobile</dt><dd>{form.phone}</dd></div>
                  <div><dt>Blood group</dt><dd>{form.bloodGroup}</dd></div>
                  <div><dt>Address</dt><dd>{[form.houseNumber, form.street, form.locality, form.city, form.district, form.state, form.pincode].filter(Boolean).join(", ")}</dd></div>
                  <div><dt>Emergency contact</dt><dd>{form.emergencyName} ({form.emergencyRelationship}) · {form.emergencyPhone}</dd></div>
                  <div><dt>Verified email</dt><dd>{form.email}</dd></div>
                </dl>
                <Button type="button" variant="secondary" onClick={() => setStep(1)}>Edit personal details</Button>
              </section>
              <section className="full-width">
                <h3 className="doc-section-heading">Role and education</h3>
                <dl className="registration-review-grid">
                  <div><dt>Employment category</dt><dd>{form.employmentType === "intern" ? "Internship" : "Full-Time Employee"}</dd></div>
                  <div><dt>Position</dt><dd>{form.position}</dd></div>
                  <div><dt>Department</dt><dd>{form.department}</dd></div>
                  <div><dt>Work mode</dt><dd>{form.workMode}</dd></div>
                  <div><dt>Highest education</dt><dd>{form.education}</dd></div>
                  {form.employmentType === "employee" && (
                    <>
                      <div><dt>Experience level</dt><dd>{form.experienceLevel === "experienced" ? "Experienced" : "Fresher"}</dd></div>
                      {form.experienceLevel === "experienced" && (
                        <div><dt>Experience</dt><dd>{form.experienceYears} years, {form.experienceMonths} months</dd></div>
                      )}
                    </>
                  )}
                  {form.proposedJoiningDate && <div><dt>Joining date</dt><dd>{form.proposedJoiningDate}</dd></div>}
                </dl>
                {form.employmentType === "intern" && (
                  <dl className="registration-review-grid">
                    <div><dt>Internship designation</dt><dd>{form.internDesignation}</dd></div>
                    <div><dt>Reporting manager / mentor</dt><dd>{form.internReportingManager}</dd></div>
                  </dl>
                )}
                <Button type="button" variant="secondary" onClick={() => setStep(3)}>Edit role details</Button>
              </section>
              <section className="full-width">
                <h3 className="doc-section-heading">Uploaded documents</h3>
                <ul className="registration-review-documents">
                  {DOCUMENT_SPECS.filter((spec) => documents[spec.key]).map((spec) => (
                    <li key={spec.key}>
                      <span>{spec.label}: {documents[spec.key]?.fileName}</span>
                      <a href={documents[spec.key]?.dataUrl ?? undefined} target="_blank" rel="noreferrer">Preview PDF</a>
                    </li>
                  ))}
                </ul>
                {form.internSignatureDataUrl && (
                  <div>
                    <strong>Intern agreement signature</strong>
                    <img
                      src={form.internSignatureDataUrl}
                      alt="Intern agreement signature preview"
                      style={{ display: "block", maxWidth: 240, maxHeight: 100, marginTop: 8 }}
                    />
                  </div>
                )}
                <Button type="button" variant="secondary" onClick={() => setStep(4)}>Edit documents</Button>
              </section>
              <section className="full-width">
                <h3 className="doc-section-heading">Account security</h3>
                <p>Your portal password is set and will not be displayed here.</p>
              </section>
            </section>
          )}

          {error && <p className="form-error full-width" role="alert">{error}</p>}
          {statusMessage && <p className="form-status full-width" role="status">{statusMessage}</p>}
          <div className="form-actions full-width">
            {step > 1 && (
              <Button variant="secondary" type="button" disabled={busy} onClick={() => { setError(""); setStatusMessage(""); setStep(step - 1); }}>
                Back
              </Button>
            )}
            <Button type="submit" disabled={busy || !invitation}>
              {busy ? (step === 5 ? "Submitting application…" : "Please wait…") : step < 5 ? "Continue to Next Step" : "Submit Application for HR Approval"}
              <ArrowUpRight size={16} />
            </Button>
          </div>
        </form>
      </section>
      <InternAgreementDialog
        open={internAgreementOpen}
        form={form}
        onClose={() => setInternAgreementOpen(false)}
        onUpdate={(key, value) => update(key, value)}
        onAccept={acceptInternAgreement}
      />
      <p className="auth-footnote">Employee accounts remain pending until approved by HR. Once approved, you receive an automated confirmation email with your employee ID.</p>
    </main>
  );
}
