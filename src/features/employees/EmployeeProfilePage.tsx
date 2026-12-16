// import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
// import { UserRound, Phone, MapPin, ShieldCheck, FileLock2, BriefcaseBusiness, Save, Camera, Upload, X } from "lucide-react";
// import type { NotifyFn, User } from "../../types";
// import { api } from "../../services/api";
// import { Button } from "../../components/ui/Button";

// const ALLOWED_PHOTO_TYPES = new Set(["image/png", "image/jpeg", "image/jpg", "image/webp"]);
// const MAX_PHOTO_BYTES = 2 * 1024 * 1024;

// function readFileAsDataUrl(file: File): Promise<string> {
//   return new Promise((resolve, reject) => {
//     const reader = new FileReader();
//     reader.onload = () => {
//       if (typeof reader.result === "string") resolve(reader.result);
//       else reject(new Error("Could not read the selected image."));
//     };
//     reader.onerror = () => reject(new Error("Could not read the selected image."));
//     reader.readAsDataURL(file);
//   });
// }

// type Profile = {
//   employeeId: string;
//   fullName: string;
//   firstName: string;
//   lastName: string;
//   email: string;
//   position: string;
//   employmentType: string;
//   department: string;
//   proposedJoiningDate: string;
//   workMode: string;
//   education: string;
//   createdAt: string | null;
//   photoUrl: string | null;
//   phone: string;
//   discussedSalary: string;
//   address: string;
//   emergencyName: string;
//   emergencyRelationship: string;
//   emergencyPhone: string;
//   updatedAt: string | null;
// };
// const empty: Profile = {
//   employeeId: "",
//   fullName: "",
//   firstName: "",
//   lastName: "",
//   email: "",
//   position: "",
//   employmentType: "",
//   department: "",
//   proposedJoiningDate: "",
//   workMode: "",
//   education: "",
//   createdAt: null,
//   photoUrl: null,
//   phone: "",
//   discussedSalary: "",
//   address: "",
//   emergencyName: "",
//   emergencyRelationship: "",
//   emergencyPhone: "",
//   updatedAt: null,
// };
// export function EmployeeProfilePage({ user, notify, onPhotoChange }: {
//   user: User; notify: NotifyFn; onPhotoChange?: (photoUrl: string | null) => void;
// }) {
//   const [form, setForm] = useState<Profile>(empty);
//   const [original, setOriginal] = useState<Profile>(empty);
//   const [photoUrl, setPhotoUrl] = useState<string | null>(user.photoUrl ?? null);
//   const [headerPhotoFailed, setHeaderPhotoFailed] = useState(false);
//   const [photoDragOver, setPhotoDragOver] = useState(false);
//   const [photoSaving, setPhotoSaving] = useState(false);
//   const [loading, setLoading] = useState(true);
//   const [saving, setSaving] = useState(false);
//   const [error, setError] = useState("");
//   const fileInputRef = useRef<HTMLInputElement>(null);
//   const cameraVideoRef = useRef<HTMLVideoElement>(null);
//   const cameraStreamRef = useRef<MediaStream | null>(null);
//   const [cameraOpen, setCameraOpen] = useState(false);
//   const [cameraError, setCameraError] = useState("");

//   function stopCamera() {
//     cameraStreamRef.current?.getTracks().forEach((track) => track.stop());
//     cameraStreamRef.current = null;
//     if (cameraVideoRef.current) cameraVideoRef.current.srcObject = null;
//     setCameraOpen(false);
//   }

//   useEffect(() => () => {
//     cameraStreamRef.current?.getTracks().forEach((track) => track.stop());
//   }, []);

//   async function openCamera() {
//     setCameraError("");
//     if (!navigator.mediaDevices?.getUserMedia) {
//       setCameraError("Camera access is unavailable. Use HTTPS or localhost, or upload a photo instead.");
//       setCameraOpen(true);
//       return;
//     }
//     try {
//       const stream = await navigator.mediaDevices.getUserMedia({
//         audio: false,
//         video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 1280 } },
//       });
//       cameraStreamRef.current = stream;
//       setCameraOpen(true);
//       requestAnimationFrame(() => {
//         if (cameraVideoRef.current) {
//           cameraVideoRef.current.srcObject = stream;
//           void cameraVideoRef.current.play().catch(() => undefined);
//         }
//       });
//     } catch (cause) {
//       const name = cause instanceof DOMException ? cause.name : "";
//       setCameraError(name === "NotAllowedError"
//         ? "Camera permission was denied. Allow camera access in your browser settings and try again."
//         : name === "NotFoundError"
//           ? "No camera was found on this device. You can upload an existing photo instead."
//           : "Could not open the camera. Check that it is not being used by another application.");
//       setCameraOpen(true);
//     }
//   }

//   function capturePhoto() {
//     const video = cameraVideoRef.current;
//     if (!video || !video.videoWidth || !video.videoHeight) {
//       setCameraError("The camera is not ready yet. Please wait a moment and try again.");
//       return;
//     }
//     const canvas = document.createElement("canvas");
//     const maxSide = 1200;
//     const scale = Math.min(1, maxSide / Math.max(video.videoWidth, video.videoHeight));
//     canvas.width = Math.round(video.videoWidth * scale);
//     canvas.height = Math.round(video.videoHeight * scale);
//     const context = canvas.getContext("2d");
//     if (!context) {
//       setCameraError("Could not capture the photo. Please use the upload option instead.");
//       return;
//     }
//     context.drawImage(video, 0, 0, canvas.width, canvas.height);
//     canvas.toBlob((blob) => {
//       if (!blob) {
//         setCameraError("Could not create the photo. Please try again.");
//         return;
//       }
//       const file = new File([blob], `employee-profile-${Date.now()}.jpg`, { type: "image/jpeg" });
//       stopCamera();
//       void uploadPhoto(file);
//     }, "image/jpeg", 0.88);
//   }

//   const load = useCallback(async () => {
//     try {
//       const profile = await api<Profile>("/api/me/profile");
//       setForm(profile); setOriginal(profile);
//       setPhotoUrl(profile.photoUrl ?? null);
//       setHeaderPhotoFailed(false);
//       setError("");
//     } catch (cause) {
//       setError(cause instanceof Error ? cause.message : "Profile could not be loaded.");
//     } finally { setLoading(false); }
//   }, []);
//   useEffect(() => { void load(); }, [load]);

//   function update(key: keyof Profile, value: string) {
//     setForm((current) => ({ ...current, [key]: value }));
//   }

//   async function uploadPhoto(file: File) {
//     if (!ALLOWED_PHOTO_TYPES.has(file.type)) {
//       setError("Please choose a valid image file (JPG, PNG, or WebP).");
//       return;
//     }
//     if (file.size > MAX_PHOTO_BYTES) {
//       setError("Profile image must be less than 2MB.");
//       return;
//     }
//     setPhotoSaving(true);
//     setError("");
//     try {
//       const dataUrl = await readFileAsDataUrl(file);
//       const result = await api<{ ok: boolean; photoUrl: string | null }>("/api/me/profile/photo", {
//         method: "POST",
//         body: JSON.stringify({ photoUrl: dataUrl }),
//       });
//       setPhotoUrl(result.photoUrl);
//       setHeaderPhotoFailed(false);
//       onPhotoChange?.(result.photoUrl);
//       notify("Your profile image was updated.");
//     } catch (cause) {
//       setError(cause instanceof Error ? cause.message : "Unable to update profile image.");
//     } finally {
//       setPhotoSaving(false);
//     }
//   }

//   async function removePhoto() {
//     setPhotoSaving(true);
//     setError("");
//     try {
//       const result = await api<{ ok: boolean; photoUrl: string | null }>("/api/me/profile/photo", {
//         method: "POST",
//         body: JSON.stringify({ photoUrl: null }),
//       });
//       setPhotoUrl(result.photoUrl);
//       setHeaderPhotoFailed(false);
//       onPhotoChange?.(result.photoUrl);
//       notify("Your profile image was removed.");
//     } catch (cause) {
//       setError(cause instanceof Error ? cause.message : "Unable to remove profile image.");
//     } finally {
//       setPhotoSaving(false);
//     }
//   }

//   async function save(event: FormEvent) {
//     event.preventDefault();
//     setSaving(true); setError("");
//     try {
//       await api("/api/me/profile", { method: "POST", body: JSON.stringify({
//         phone: form.phone, address: form.address,
//       }) });
//       notify("Your address and mobile number were saved.");
//       await load();
//     } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to save profile."); }
//     finally { setSaving(false); }
//   }
//   const activePhotoUrl = photoUrl && !headerPhotoFailed ? photoUrl : null;
//   if (loading) return <div className="page-content"><p>Loading your profile…</p></div>;
//   return (
//     <div className="page-content employee-hub">
//       <header className="hub-page-header">
//         <div className={`hub-heading-icon ${activePhotoUrl ? "has-photo" : ""}`}>
//           {activePhotoUrl ? (
//             <img
//               src={activePhotoUrl}
//               alt={`${user.name} profile`}
//               className="hub-heading-photo"
//               onError={() => setHeaderPhotoFailed(true)}
//             />
//           ) : (
//             <UserRound size={26} aria-hidden="true" />
//           )}
//         </div>
//         <div><p className="hub-eyebrow">MY WORKSPACE</p>
//           <h1>My Profile</h1>
//           <p>Keep your contact details accurate and securely manage your employee information, {user.name}.</p></div>
//       </header>
//       {error && <p role="alert" className="form-error-banner">{error}</p>}
//       <section
//         className={`hub-card hub-photo-card ${photoDragOver ? "photo-card-dragover" : ""} ${activePhotoUrl ? "photo-card-filled" : ""}`}
//         onDragOver={(event) => {
//           event.preventDefault();
//           if (!photoSaving) setPhotoDragOver(true);
//         }}
//         onDragLeave={() => setPhotoDragOver(false)}
//         onDrop={(event) => {
//           event.preventDefault();
//           setPhotoDragOver(false);
//           const file = event.dataTransfer.files?.[0];
//           if (file && !photoSaving) void uploadPhoto(file);
//         }}
//       >
//         <div className="hub-card-title">
//           <Camera size={19} aria-hidden="true" />
//           <div>
//             <h2>Profile photo</h2>
//             <p>Upload a profile image so it appears on your profile header, top bar, and team directory.</p>
//           </div>
//         </div>
//         <div className="photo-card-body">
//           <div
//             className="photo-avatar-wrap"
//             role="button"
//             tabIndex={0}
//             aria-label={activePhotoUrl ? "Change profile photo" : "Upload profile photo"}
//             title={activePhotoUrl ? "Click to change profile photo" : "Click to upload profile photo"}
//             onClick={() => { if (!photoSaving) fileInputRef.current?.click(); }}
//             onKeyDown={(event) => {
//               if ((event.key === "Enter" || event.key === " ") && !photoSaving) {
//                 event.preventDefault();
//                 fileInputRef.current?.click();
//               }
//             }}
//           >
//             {activePhotoUrl ? (
//               <img src={activePhotoUrl} alt={`${user.name} profile preview`} className="photo-avatar-img" />
//             ) : (
//               <div className="photo-avatar-placeholder">
//                 <UserRound size={36} className="photo-avatar-icon" aria-hidden="true" />
//               </div>
//             )}
//             <span className="photo-avatar-badge" aria-hidden="true">
//               <Camera size={13} />
//             </span>
//           </div>
//           <div className="photo-meta-col">
//             <input
//               ref={fileInputRef}
//               type="file"
//               id="profile-photo-upload"
//               aria-label="Upload profile photo"
//               accept="image/png, image/jpeg, image/jpg, image/webp"
//               style={{ display: "none" }}
//               onChange={(event) => {
//                 const file = event.target.files?.[0];
//                 event.target.value = "";
//                 if (file) void uploadPhoto(file);
//               }}
//             />
//             <div className="photo-action-buttons">
//               <Button
//                 type="button"
//                 variant="secondary"
//                 className="photo-upload-btn"
//                 disabled={photoSaving}
//                 onClick={() => void openCamera()}
//               >
//                 <Camera size={14} aria-hidden="true" />
//                 Open camera
//               </Button>
//               <Button
//                 type="button"
//                 variant="secondary"
//                 className="photo-upload-btn"
//                 disabled={photoSaving}
//                 onClick={() => fileInputRef.current?.click()}
//               >
//                 <Upload size={14} aria-hidden="true" />
//                 {photoSaving ? "Saving…" : activePhotoUrl ? "Change photo" : "Upload photo"}
//               </Button>
//               {activePhotoUrl && (
//                 <Button
//                   type="button"
//                   variant="quiet"
//                   className="photo-remove-btn"
//                   disabled={photoSaving}
//                   onClick={() => void removePhoto()}
//                 >
//                   <X size={14} aria-hidden="true" /> Remove
//                 </Button>
//               )}
//             </div>
//             <div className="photo-guidelines">
//               <span>JPG, PNG or WebP</span>
//               <span aria-hidden="true">•</span>
//               <span>Max 2 MB</span>
//               <span aria-hidden="true">•</span>
//               <span>Click or drag and drop to upload</span>
//             </div>
//           </div>
//         </div>
//       </section>
//       {cameraOpen && (
//         <div
//           role="presentation"
//           onClick={(event) => { if (event.target === event.currentTarget) stopCamera(); }}
//           style={{ position: "fixed", inset: 0, zIndex: 1000, background: "rgba(0,0,0,.72)", display: "grid", placeItems: "center", padding: 16 }}
//         >
//           <section role="dialog" aria-modal="true" aria-labelledby="employee-camera-title" className="hub-card" style={{ width: "min(100%, 560px)", maxHeight: "90vh", overflow: "auto" }}>
//             <div className="hub-card-title" style={{ justifyContent: "space-between" }}>
//               <div><h2 id="employee-camera-title">Take profile photo</h2><p>Position your face in the frame and capture a photo.</p></div>
//               <Button type="button" variant="quiet" onClick={stopCamera}><X size={16} /> Close</Button>
//             </div>
//             {cameraError ? <p role="alert" className="form-error-banner">{cameraError}</p> : null}
//             <video
//               ref={cameraVideoRef}
//               autoPlay
//               muted
//               playsInline
//               aria-label="Live camera preview"
//               style={{ display: cameraStreamRef.current ? "block" : "none", width: "100%", maxHeight: "55vh", objectFit: "cover", borderRadius: 12, background: "#111" }}
//             />
//             <div className="hub-save-actions" style={{ justifyContent: "flex-end", marginTop: 16 }}>
//               <Button type="button" variant="secondary" onClick={stopCamera}>Cancel</Button>
//               <Button type="button" onClick={capturePhoto} disabled={!cameraStreamRef.current}> <Camera size={16} /> Capture photo</Button>
//             </div>
//           </section>
//         </div>
//       )}
//       <form className="hub-profile-grid" onSubmit={save}>
//         <section className="hub-card">
//           <div className="hub-card-title"><UserRound size={19} aria-hidden="true"/><div><h2>Personal information</h2><p>Your official company identity is verified by management.</p></div></div>
//           <div className="hub-form-grid">
//             <label>Full name<input value={form.fullName} readOnly aria-readonly="true" title="Contact management for legal name corrections" /></label>
//             <label>Employee ID<input value={form.employeeId} readOnly aria-readonly="true" /></label>
//             <label>Work email<input value={form.email} readOnly aria-readonly="true" /></label>
//             <label>Job title<input value={form.position} readOnly aria-readonly="true" /></label>
//           </div>
//           <p className="hub-footnote"><ShieldCheck size={15}/> Identity, job title and company email changes require verification by management.</p>
//         </section>
//         <section className="hub-card">
//           <div className="hub-card-title"><BriefcaseBusiness size={19} aria-hidden="true"/><div><h2>Employment information</h2><p>Details provided during employee registration.</p></div></div>
//           <div className="hub-form-grid">
//             <label>Employment category<input value={form.employmentType === "intern" ? "Internship" : form.employmentType === "employee" ? "Full-Time Employee" : ""} readOnly /></label>
//             <label>Department<input value={form.department} readOnly /></label>
//             <label>Preferred work mode<input value={form.workMode === "onsite" ? "On-site" : form.workMode === "remote" ? "Remote" : form.workMode === "hybrid" ? "Hybrid" : ""} readOnly /></label>
//             <label>Joining date<input value={form.proposedJoiningDate || ""} readOnly /></label>
//             <label className="hub-field-wide">Discussed monthly salary<input value={form.discussedSalary} readOnly /></label>
//           </div>
//         </section>
//         <section className="hub-card">
//           <div className="hub-card-title"><ShieldCheck size={19} aria-hidden="true"/><div><h2>Educational qualification</h2><p>Qualification summary supplied during registration.</p></div></div>
//           <div className="hub-form-grid">
//             <label className="hub-field-wide">Highest educational qualification<textarea rows={3} value={form.education} readOnly /></label>
//           </div>
//         </section>
//         <section className="hub-card">
//           <div className="hub-card-title"><Phone size={19} aria-hidden="true"/><div><h2>Contact information</h2><p>Where the company can reach you.</p></div></div>
//           <div className="hub-form-grid">
//             <label>Phone number<input type="tel" maxLength={20} value={form.phone} onChange={(event)=>update("phone",event.target.value)} placeholder="+91 98765 43210" /></label>
//             <label className="hub-field-wide">Address<textarea rows={3} maxLength={600} value={form.address} onChange={(event)=>update("address",event.target.value)} placeholder="Enter your current address" /></label>
//           </div>
//         </section>
//         <section className="hub-card">
//           <div className="hub-card-title"><MapPin size={19} aria-hidden="true"/><div><h2>Emergency contact</h2><p>A trusted contact in case of an emergency.</p></div></div>
//           <div className="hub-form-grid">
//             <label>Contact name<input value={form.emergencyName} readOnly aria-readonly="true" /></label>
//             <label>Relationship<input value={form.emergencyRelationship} readOnly aria-readonly="true" /></label>
//             <label>Contact number<input type="tel" value={form.emergencyPhone} readOnly aria-readonly="true" /></label>
//           </div>
//         </section>
//         <section className="hub-card">
//           <div className="hub-card-title"><FileLock2 size={19} aria-hidden="true"/><div><h2>Documents &amp; certificates</h2><p>Protected employment verification</p></div></div>
//           <div className="hub-restricted">
//             <ShieldCheck size={24} aria-hidden="true" />
//             <div><strong>Private document collection</strong><p>Your education certificates and identity documents submitted during registration remain in encrypted verification storage for authorized reviewers. For privacy, these sensitive files are not displayed in your employee profile.</p></div>
//           </div>
//           <p className="hub-footnote">For document access or verified corrections, contact your authorized administrator. Do not send identity documents through public forms.</p>
//         </section>
//         <div className="hub-save-bar">
//           <div><BriefcaseBusiness size={17} aria-hidden="true"/> Only your address and mobile number can be edited here. Profile photo can be changed above.</div>
//           <div className="hub-save-actions">
//             <Button type="button" variant="secondary" onClick={()=>{setForm(original);setError("");}} disabled={saving}>Discard</Button>
//             <Button type="submit" disabled={saving}><Save size={16} aria-hidden="true"/> {saving?"Saving…":"Save Changes"}</Button>
//           </div>
//         </div>
//       </form>
//     </div>
//   );
// }


import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { UserRound, SquarePen, Save, Camera, Upload, X, ShieldCheck, FileCheck2 } from "lucide-react";
import type { NotifyFn, User } from "../../types";
import { api } from "../../services/api";
import { Button } from "../../components/ui/Button";
import { CompanyAgreementDialog } from "../agreements/CompanyAgreementDialog";

type CompanyAgreementDocument = {
  id: number;
  status: "sent" | "pending" | "done" | "expired";
  sentAt: string;
  deadlineStartedAt: string | null;
  dueAt: string | null;
  completedAt: string | null;
  employmentType: "employee" | "intern";
  templateName: string;
  templateVersion: number;
};

const ALLOWED_PHOTO_TYPES = new Set(["image/png", "image/jpeg", "image/jpg", "image/webp"]);
const MAX_PHOTO_BYTES = 2 * 1024 * 1024;

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("Could not read the selected image."));
    };
    reader.onerror = () => reject(new Error("Could not read the selected image."));
    reader.readAsDataURL(file);
  });
}

type Profile = {
  employeeId: string;
  fullName: string;
  firstName: string;
  lastName: string;
  email: string;
  position: string;
  employmentType: string;
  department: string;
  proposedJoiningDate: string;
  workMode: string;
  education: string;
  createdAt: string | null;
  photoUrl: string | null;
  phone: string;
  discussedSalary: string;
  address: string;
  emergencyName: string;
  emergencyRelationship: string;
  emergencyPhone: string;
  updatedAt: string | null;
};

const empty: Profile = {
  employeeId: "",
  fullName: "",
  firstName: "",
  lastName: "",
  email: "",
  position: "",
  employmentType: "",
  department: "",
  proposedJoiningDate: "",
  workMode: "",
  education: "",
  createdAt: null,
  photoUrl: null,
  phone: "",
  discussedSalary: "",
  address: "",
  emergencyName: "",
  emergencyRelationship: "",
  emergencyPhone: "",
  updatedAt: null,
};

function formatEmploymentCategory(value: string) {
  if (value === "intern") return "Internship";
  if (value === "employee") return "Full-Time Employee";
  return value || "—";
}

function formatWorkMode(value: string) {
  if (value === "onsite") return "On-site";
  if (value === "remote") return "Remote";
  if (value === "hybrid") return "Hybrid";
  return value || "—";
}

export function EmployeeProfilePage({
  user,
  notify,
  onPhotoChange,
  onProfileChange,
}: {
  user: User;
  notify: NotifyFn;
  onPhotoChange?: (photoUrl: string | null) => void;
  onProfileChange?: (updates: Partial<User>) => void;
}) {
  const isAdminUser = user.role === "ceo";
  const [form, setForm] = useState<Profile>(empty);
  const [original, setOriginal] = useState<Profile>(empty);
  const [photoUrl, setPhotoUrl] = useState<string | null>(user.photoUrl ?? null);
  const [headerPhotoFailed, setHeaderPhotoFailed] = useState(false);
  const [photoDragOver, setPhotoDragOver] = useState(false);
  const [photoSaving, setPhotoSaving] = useState(false);
  const [photoOptionsOpen, setPhotoOptionsOpen] = useState(false);
  const [companyAgreements, setCompanyAgreements] = useState<CompanyAgreementDocument[]>([]);
  const [agreementsLoading, setAgreementsLoading] = useState(true);
  const [openAgreementId, setOpenAgreementId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [error, setError] = useState("");

  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraVideoRef = useRef<HTMLVideoElement>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState("");

  function stopCamera() {
    cameraStreamRef.current?.getTracks().forEach((track) => track.stop());
    cameraStreamRef.current = null;
    if (cameraVideoRef.current) cameraVideoRef.current.srcObject = null;
    setCameraOpen(false);
  }

  useEffect(
    () => () => {
      cameraStreamRef.current?.getTracks().forEach((track) => track.stop());
    },
    []
  );

  async function openCamera() {
    setCameraError("");
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError("Camera access is unavailable. Use HTTPS or localhost, or upload a photo instead.");
      setCameraOpen(true);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 1280 } },
      });
      cameraStreamRef.current = stream;
      setCameraOpen(true);
      requestAnimationFrame(() => {
        if (cameraVideoRef.current) {
          cameraVideoRef.current.srcObject = stream;
          void cameraVideoRef.current.play().catch(() => undefined);
        }
      });
    } catch (cause) {
      const name = cause instanceof DOMException ? cause.name : "";
      setCameraError(
        name === "NotAllowedError"
          ? "Camera permission was denied. Allow camera access in your browser settings and try again."
          : name === "NotFoundError"
            ? "No camera was found on this device. You can upload an existing photo instead."
            : "Could not open the camera. Check that it is not being used by another application."
      );
      setCameraOpen(true);
    }
  }

  function capturePhoto() {
    const video = cameraVideoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) {
      setCameraError("The camera is not ready yet. Please wait a moment and try again.");
      return;
    }
    const canvas = document.createElement("canvas");
    const maxSide = 1200;
    const scale = Math.min(1, maxSide / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const context = canvas.getContext("2d");
    if (!context) {
      setCameraError("Could not capture the photo. Please use the upload option instead.");
      return;
    }
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          setCameraError("Could not create the photo. Please try again.");
          return;
        }
        const file = new File([blob], `employee-profile-${Date.now()}.jpg`, { type: "image/jpeg" });
        stopCamera();
        void uploadPhoto(file);
      },
      "image/jpeg",
      0.88
    );
  }

  const load = useCallback(async () => {
    try {
      const profile = await api<Profile>("/api/me/profile");
      setForm(profile);
      setOriginal(profile);
      setPhotoUrl(profile.photoUrl ?? null);
      setHeaderPhotoFailed(false);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Profile could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, []);

  const loadCompanyAgreements = useCallback(async () => {
    if (user.role !== "employee") {
      setAgreementsLoading(false);
      return;
    }
    setAgreementsLoading(true);
    try {
      const result = await api<{ agreements: CompanyAgreementDocument[] }>("/api/me/agreements");
      setCompanyAgreements(result.agreements.filter((agreement) => agreement.status === "done"));
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : "Could not load your company agreements.", "error");
    } finally {
      setAgreementsLoading(false);
    }
  }, [notify, user.role]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    void loadCompanyAgreements();
    window.addEventListener("metaminds:agreements-updated", loadCompanyAgreements);
    return () => window.removeEventListener("metaminds:agreements-updated", loadCompanyAgreements);
  }, [loadCompanyAgreements]);

  function update(key: keyof Profile, value: string) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function uploadPhoto(file: File) {
    if (!ALLOWED_PHOTO_TYPES.has(file.type)) {
      setError("Please choose a valid image file (JPG, PNG, or WebP).");
      return;
    }
    if (file.size > MAX_PHOTO_BYTES) {
      setError("Profile image must be less than 2MB.");
      return;
    }
    setPhotoSaving(true);
    setError("");
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const result = await api<{ ok: boolean; photoUrl: string | null }>("/api/me/profile/photo", {
        method: "POST",
        body: JSON.stringify({ photoUrl: dataUrl }),
      });
      setPhotoUrl(result.photoUrl);
      setHeaderPhotoFailed(false);
      onPhotoChange?.(result.photoUrl);
      notify("Your profile image was updated.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to update profile image.");
    } finally {
      setPhotoSaving(false);
    }
  }

  async function removePhoto() {
    setPhotoSaving(true);
    setError("");
    try {
      const result = await api<{ ok: boolean; photoUrl: string | null }>("/api/me/profile/photo", {
        method: "POST",
        body: JSON.stringify({ photoUrl: null }),
      });
      setPhotoUrl(result.photoUrl);
      setHeaderPhotoFailed(false);
      onPhotoChange?.(result.photoUrl);
      setPhotoOptionsOpen(false);
      notify("Your profile image was removed.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to remove profile image.");
    } finally {
      setPhotoSaving(false);
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      await api<{ ok: boolean; name?: string; position?: string }>("/api/me/profile", {
        method: "POST",
        body: JSON.stringify({
          ...(isAdminUser
            ? {
                fullName: form.fullName,
                position: form.position,
                emergencyName: form.emergencyName ?? "",
                emergencyRelationship: form.emergencyRelationship ?? "",
                emergencyPhone: form.emergencyPhone ?? "",
              }
            : {}),
          phone: form.phone,
          address: form.address,
        }),
      });
      if (isAdminUser) {
        onProfileChange?.({
          name: form.fullName.trim() || user.name,
          position: form.position.trim() || user.position,
        });
      }
      notify(isAdminUser ? "Your admin profile details were saved." : "Your address and mobile number were saved.");
      setIsEditing(false);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to save profile.");
    } finally {
      setSaving(false);
    }
  }

  function handleCancelEdit() {
    setForm(original);
    setError("");
    setIsEditing(false);
  }

  const activePhotoUrl = photoUrl && !headerPhotoFailed ? photoUrl : null;
  const displayName = form.fullName || user.name;
  const displayDesignation = form.position || user.role || "Employee";
const displayStatus = "APPROVED";
  if (loading) {
    return (
      <div className="page-content">
        <p>Loading your profile…</p>
      </div>
    );
  }

  return (
    <div className="page-content profile-template-page">
      <div className="profile-template-header">
        <div>
          <h1>My Profile</h1>
          <nav className="profile-breadcrumb" aria-label="Breadcrumb">
            <span>{isAdminUser ? "Executive Admin" : "Employee"}</span>
            <span aria-hidden="true">/</span>
            <span className="is-current">My Profile</span>
          </nav>
        </div>
      </div>

      {error && (
        <p role="alert" className="form-error-banner">
          {error}
        </p>
      )}

      <section
        className={`profile-main-card ${photoDragOver ? "is-dragover" : ""}`}
        onDragOver={(event) => {
          event.preventDefault();
          if (!photoSaving) setPhotoDragOver(true);
        }}
        onDragLeave={() => setPhotoDragOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setPhotoDragOver(false);
          const file = event.dataTransfer.files?.[0];
          if (file && !photoSaving) void uploadPhoto(file);
        }}
      >
        <div className="profile-card-topbar">
          <h2>{isAdminUser ? "Administrator Information" : "Employee Information"}</h2>
          {!isEditing ? (
            <button
              type="button"
              className="profile-edit-btn"
              onClick={() => setIsEditing(true)}
            >
              <SquarePen size={15} aria-hidden="true" />
              Edit Profile
            </button>
          ) : (
            <div className="profile-edit-top-actions">
              <Button
                type="button"
                variant="secondary"
                onClick={handleCancelEdit}
                disabled={saving}
              >
                Cancel
              </Button>
              <Button type="submit" form="profile-edit-form" disabled={saving}>
                <Save size={15} aria-hidden="true" />
                {saving ? "Saving…" : "Save Changes"}
              </Button>
            </div>
          )}
        </div>

        {/* Centered Profile Identity Hero */}
        <div className="profile-hero-center">
          <button
            type="button"
            className="profile-hero-avatar-wrap"
            aria-label={photoUrl ? "Change profile photo" : "Add profile photo"}
            title="Click to update your profile photo"
            disabled={photoSaving}
            onClick={() => {
              setPhotoOptionsOpen(true);
            }}
          >
            {activePhotoUrl ? (
              <img
                src={activePhotoUrl}
                alt={`${displayName} profile`}
                className="profile-hero-avatar-img"
                onError={() => setHeaderPhotoFailed(true)}
              />
            ) : (
              <div className="profile-hero-avatar-fallback">
                <UserRound size={42} aria-hidden="true" />
              </div>
            )}
            <span className="profile-hero-cam-badge" aria-hidden="true">
              <Camera size={14} />
            </span>
          </button>

          <input
            ref={fileInputRef}
            type="file"
            id="profile-photo-upload"
            aria-label="Upload profile photo"
            accept="image/png, image/jpeg, image/jpg, image/webp"
            style={{ display: "none" }}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void uploadPhoto(file);
            }}
          />

          <h3 className="profile-hero-name">{displayName}</h3>
          <p className="profile-hero-role">{displayDesignation}</p>
          <span className="profile-approved-pill">{displayStatus}</span>
        </div>

        {/* Inner Information Box matching template */}
        <div className="profile-info-subcard">
          <div className="profile-subcard-header">
            <h3>{isAdminUser ? "Executive Profile & Contact Details" : "All Employee Information"}</h3>
          </div>

          {!isEditing ? (
            <dl className="profile-two-col-grid">
              <div className="profile-info-item">
                <dt>Employee Code</dt>
                <dd>{form.employeeId || "—"}</dd>
              </div>
              <div className="profile-info-item">
                <dt>Full Name</dt>
                <dd>{form.fullName || "—"}</dd>
              </div>

              <div className="profile-info-item">
                <dt>Email</dt>
                <dd>{form.email || "—"}</dd>
              </div>
              <div className="profile-info-item">
                <dt>Phone</dt>
                <dd>{form.phone || "—"}</dd>
              </div>

              <div className="profile-info-item">
                <dt>Joining Date</dt>
                <dd>{form.proposedJoiningDate || "—"}</dd>
              </div>
              <div className="profile-info-item">
                <dt>Work Mode</dt>
                <dd>{formatWorkMode(form.workMode)}</dd>
              </div>

              <div className="profile-info-item">
                <dt>Address</dt>
                <dd>{form.address || "—"}</dd>
              </div>
              <div className="profile-info-item">
                <dt>Employment Category</dt>
                <dd>{formatEmploymentCategory(form.employmentType)}</dd>
              </div>

              <div className="profile-info-item">
                <dt>Department</dt>
                <dd>{form.department || "—"}</dd>
              </div>
              <div className="profile-info-item">
                <dt>Designation</dt>
                <dd>{form.position || "—"}</dd>
              </div>

              <div className="profile-info-item">
                <dt>Higher Education</dt>
                <dd>{form.education || "—"}</dd>
              </div>
              <div className="profile-info-item">
                <dt>Discussed Salary</dt>
                <dd>{form.discussedSalary || "—"}</dd>
              </div>

              <div className="profile-info-item">
                <dt>Emergency Contact</dt>
                <dd>
                  {form.emergencyName
                    ? `${form.emergencyName}${form.emergencyRelationship ? ` (${form.emergencyRelationship})` : ""}`
                    : "—"}
                </dd>
              </div>
              <div className="profile-info-item">
                <dt>Emergency Phone</dt>
                <dd>{form.emergencyPhone || "—"}</dd>
              </div>
            </dl>
          ) : (
            <form id="profile-edit-form" className="profile-edit-grid" onSubmit={save}>
              <label className="profile-edit-field">
                <span>Employee Code</span>
                <input value={form.employeeId} readOnly aria-readonly="true" />
              </label>
              <label className={`profile-edit-field ${isAdminUser ? "is-editable" : ""}`}>
                <span>{isAdminUser ? "Display Name (Editable)" : "Full Name"}</span>
                <input
                  value={form.fullName}
                  readOnly={!isAdminUser}
                  aria-readonly={!isAdminUser}
                  required={isAdminUser}
                  minLength={isAdminUser ? 2 : undefined}
                  maxLength={120}
                  onChange={isAdminUser ? (event) => update("fullName", event.target.value) : undefined}
                  placeholder={isAdminUser ? "Enter executive display name" : undefined}
                />
              </label>

              <label className="profile-edit-field">
                <span>Email</span>
                <input value={form.email} readOnly aria-readonly="true" />
              </label>
              <label className="profile-edit-field is-editable">
                <span>Phone (Editable)</span>
                <input
                  type="tel"
                  maxLength={20}
                  value={form.phone}
                  onChange={(event) => update("phone", event.target.value)}
                  placeholder="+91 98765 43210"
                />
              </label>

              <label className="profile-edit-field">
                <span>Department</span>
                <input value={form.department} readOnly aria-readonly="true" />
              </label>
              <label className={`profile-edit-field ${isAdminUser ? "is-editable" : ""}`}>
                <span>{isAdminUser ? "Executive Title (Editable)" : "Designation"}</span>
                <input
                  value={form.position}
                  readOnly={!isAdminUser}
                  aria-readonly={!isAdminUser}
                  required={isAdminUser}
                  minLength={isAdminUser ? 2 : undefined}
                  maxLength={120}
                  onChange={isAdminUser ? (event) => update("position", event.target.value) : undefined}
                  placeholder={isAdminUser ? "e.g. Chief Executive Officer" : undefined}
                />
              </label>

              <label className="profile-edit-field is-wide is-editable">
                <span>Address (Editable)</span>
                <textarea
                  rows={3}
                  maxLength={600}
                  value={form.address}
                  onChange={(event) => update("address", event.target.value)}
                  placeholder="Enter your current address"
                />
              </label>

              <p className="profile-edit-note is-wide">
                <ShieldCheck size={15} aria-hidden="true" />
                {isAdminUser
                  ? "Update your display name, executive title, profile picture, phone number, and office/contact address above."
                  : "Only your phone number, address, and profile photo can be updated here. Contact HR/Management to update verified employment records."}
              </p>
            </form>
          )}
        </div>
      </section>

      {user.role === "employee" && (
        <section className="hub-card agreement-documents-card" aria-labelledby="company-agreements-title">
          <div className="hub-card-title agreement-documents-heading">
            <div>
              <span className="agreement-section-kicker">SIGNED EMPLOYEE RECORDS</span>
              <h2 id="company-agreements-title">Company Agreements</h2>
              <p>Completed company policies and agreements are stored separately from your onboarding documents.</p>
            </div>
            <ShieldCheck size={21} aria-hidden="true" />
          </div>
          {agreementsLoading ? (
            <p className="agreement-documents-message">Loading your agreements…</p>
          ) : companyAgreements.length ? (
            <div className="agreement-document-list">
              {companyAgreements.map((agreement) => (
                <article className="agreement-document-row" key={agreement.id}>
                  <span className="agreement-document-icon"><FileCheck2 size={19} /></span>
                  <div>
                    <strong>{agreement.employmentType === "intern" ? "Intern Agreement" : "Employee Agreement"}</strong>
                    <span>{agreement.templateName} · Version {agreement.templateVersion}</span>
                    <small>Signed {agreement.completedAt ? new Intl.DateTimeFormat("en-IN", { dateStyle: "medium" }).format(new Date(agreement.completedAt)) : "—"}</small>
                  </div>
                  <Button type="button" variant="secondary" onClick={() => setOpenAgreementId(agreement.id)}>
                    View signed agreement
                  </Button>
                </article>
              ))}
            </div>
          ) : (
            <p className="agreement-documents-message">Your completed company agreements will appear here.</p>
          )}
        </section>
      )}

      {openAgreementId !== null && (
        <CompanyAgreementDialog
          agreementId={openAgreementId}
          notify={notify}
          onClose={() => setOpenAgreementId(null)}
        />
      )}

      {photoOptionsOpen && (
        <div
          className="modal-backdrop profile-photo-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !photoSaving) {
              setPhotoOptionsOpen(false);
            }
          }}
        >
          <section
            className="modal-card profile-photo-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="profile-photo-dialog-title"
          >
            <div className="modal-heading">
              <div>
                <p className="eyebrow">PROFILE PHOTO</p>
                <h2 id="profile-photo-dialog-title">Update your profile photo</h2>
              </div>
              <button
                type="button"
                className="icon-button"
                aria-label="Close photo options"
                disabled={photoSaving}
                onClick={() => setPhotoOptionsOpen(false)}
              >
                <X size={19} />
              </button>
            </div>
            <p className="profile-photo-dialog-description">
              Take a new photo with your camera or choose an image from this device.
            </p>
            <div className="profile-photo-dialog-actions">
              <Button
                type="button"
                variant="secondary"
                disabled={photoSaving}
                onClick={() => {
                  setPhotoOptionsOpen(false);
                  void openCamera();
                }}
              >
                <Camera size={15} aria-hidden="true" />
                Take photo
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={photoSaving}
                onClick={() => {
                  setPhotoOptionsOpen(false);
                  fileInputRef.current?.click();
                }}
              >
                <Upload size={15} aria-hidden="true" />
                Choose image
              </Button>
              {photoUrl && (
                <Button
                  type="button"
                  variant="quiet"
                  className="photo-remove-btn"
                  disabled={photoSaving}
                  onClick={() => void removePhoto()}
                >
                  <X size={14} aria-hidden="true" />
                  Remove photo
                </Button>
              )}
            </div>
          </section>
        </div>
      )}

      {cameraOpen && (
        <div
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget) stopCamera();
          }}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 1000,
            background: "rgba(0,0,0,.72)",
            display: "grid",
            placeItems: "center",
            padding: 16,
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="employee-camera-title"
            className="hub-card"
            style={{ width: "min(100%, 560px)", maxHeight: "90vh", overflow: "auto" }}
          >
            <div className="hub-card-title" style={{ justifyContent: "space-between" }}>
              <div>
                <h2 id="employee-camera-title">Take profile photo</h2>
                <p>Position your face in the frame and capture a photo.</p>
              </div>
              <Button type="button" variant="quiet" onClick={stopCamera}>
                <X size={16} /> Close
              </Button>
            </div>
            {cameraError ? (
              <p role="alert" className="form-error-banner">
                {cameraError}
              </p>
            ) : null}
            <video
              ref={cameraVideoRef}
              autoPlay
              muted
              playsInline
              aria-label="Live camera preview"
              style={{
                display: cameraStreamRef.current ? "block" : "none",
                width: "100%",
                maxHeight: "55vh",
                objectFit: "cover",
                borderRadius: 12,
                background: "#111",
              }}
            />
            <div className="hub-save-actions" style={{ justifyContent: "flex-end", marginTop: 16 }}>
              <Button type="button" variant="secondary" onClick={stopCamera}>
                Cancel
              </Button>
              <Button type="button" onClick={capturePhoto} disabled={!cameraStreamRef.current}>
                <Camera size={16} /> Capture photo
              </Button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}