import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Clock,
  Coffee,
  Loader2,
  X,
} from "lucide-react";
import type { CheckoutReason } from "../../types";

export type CheckOutOption = "" | "workday_complete" | "take_break" | "leaving_early" | "other";

export interface CheckOutModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirmBreak: () => Promise<void>;
  onConfirmCheckout: (
    reason: CheckoutReason,
    note?: string,
    reportData?: { workSummary: string; projectReference?: string; blockers?: string }
  ) => Promise<void>;
}

export function CheckOutModal({
  isOpen,
  onClose,
  onConfirmBreak,
  onConfirmCheckout,
}: CheckOutModalProps) {
  const [step, setStep] = useState<1 | 2>(1);
  const [selectedOption, setSelectedOption] = useState<CheckOutOption>("");
  const [workSummary, setWorkSummary] = useState("");
  const [projectReference, setProjectReference] = useState("");
  const [blockers, setBlockers] = useState("");
  const [showAdditional, setShowAdditional] = useState(false);
  const [explanationNote, setExplanationNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const workSummaryRef = useRef<HTMLTextAreaElement>(null);
  const explanationRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (isOpen) {
      setStep(1);
      setSelectedOption("");
      setWorkSummary("");
      setProjectReference("");
      setBlockers("");
      setShowAdditional(false);
      setExplanationNote("");
      setError(null);
      setSubmitting(false);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !submitting) {
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, submitting, onClose]);

  useEffect(() => {
    if (!isOpen || step !== 2) return;
    setError(null);
    if (selectedOption === "workday_complete") {
      setTimeout(() => workSummaryRef.current?.focus(), 50);
    } else if (selectedOption === "leaving_early" || selectedOption === "other") {
      setTimeout(() => explanationRef.current?.focus(), 50);
    }
  }, [step, selectedOption, isOpen]);

  if (!isOpen) return null;

  const isStep2Ready =
    selectedOption === "take_break" ||
    (selectedOption === "workday_complete" && workSummary.trim().length >= 20) ||
    ((selectedOption === "leaving_early" || selectedOption === "other") &&
      explanationNote.trim().length >= 3);

  async function handleStep1Continue(e: FormEvent) {
    e.preventDefault();
    if (!selectedOption) {
      setError("Please choose a reason before continuing.");
      return;
    }
    setError(null);
    setStep(2);
  }

  async function handleFinalSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting || !isStep2Ready) return;

    setError(null);

    if (selectedOption === "take_break") {
      setSubmitting(true);
      try {
        await onConfirmBreak();
        onClose();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Unable to pause session.");
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (selectedOption === "workday_complete") {
      const trimmed = workSummary.trim();
      if (trimmed.length < 20) {
        setError(`Work summary must be at least 20 characters (currently ${trimmed.length}).`);
        workSummaryRef.current?.focus();
        return;
      }
      if (trimmed.length > 2000) {
        setError("Work summary cannot exceed 2,000 characters.");
        return;
      }

      setSubmitting(true);
      try {
        await onConfirmCheckout("workday_complete", trimmed, {
          workSummary: trimmed,
          projectReference: projectReference.trim() || undefined,
          blockers: blockers.trim() || undefined,
        });
        onClose();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Unable to complete workday.");
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (selectedOption === "leaving_early" || selectedOption === "other") {
      const trimmed = explanationNote.trim();
      if (trimmed.length < 3) {
        setError("Explanation must be at least 3 characters.");
        explanationRef.current?.focus();
        return;
      }
      if (trimmed.length > 500) {
        setError("Explanation cannot exceed 500 characters.");
        return;
      }

      setSubmitting(true);
      try {
        await onConfirmCheckout(selectedOption, trimmed);
        onClose();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Unable to complete check-out.");
      } finally {
        setSubmitting(false);
      }
    }
  }

  return (
    <div
      className="modal-backdrop checkout-modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div
        className="modal-dialog checkout-modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="checkout-modal-title"
        style={{ maxWidth: 460 }}
      >
        <div className="checkout-modal-header">
          <div className="checkout-header-left">
            <div className="checkout-header-icon-wrap" aria-hidden="true">
              <Clock size={20} className="checkout-clock-icon" />
            </div>
            <div>
              <h2 id="checkout-modal-title" className="checkout-title">
                {step === 1
                  ? "Check out"
                  : selectedOption === "take_break"
                  ? "Take a break"
                  : "Work update"}
              </h2>
              <p className="checkout-subtitle">
                {step === 1
                  ? "Why are you checking out?"
                  : selectedOption === "workday_complete"
                  ? "Please describe the work you completed before checking out."
                  : selectedOption === "take_break"
                  ? "Pause your active workday timer temporarily."
                  : "Provide a short note before checking out."}
              </p>
            </div>
          </div>
          <button
            type="button"
            className="checkout-close-btn"
            aria-label="Close dialog"
            onClick={onClose}
            disabled={submitting}
          >
            <X size={18} />
          </button>
        </div>

        {step === 1 ? (
          <form onSubmit={handleStep1Continue} noValidate className="checkout-modal-form">
            <div className="checkout-form-panel">
              <label htmlFor="checkout-reason-select" className="field-title" style={{ display: "block", marginBottom: 8 }}>
                Reason <span className="required-star">*</span>
              </label>
              <select
                id="checkout-reason-select"
                value={selectedOption}
                onChange={(e) => {
                  setSelectedOption(e.target.value as CheckOutOption);
                  setError(null);
                }}
                disabled={submitting}
                className="checkout-input"
                style={{ width: "100%", height: 42 }}
              >
                <option value="">Choose a reason</option>
                <option value="workday_complete">Workday Complete</option>
                <option value="leaving_early">Leaving Early</option>
                <option value="take_break">Take a Break</option>
                <option value="other">Other Reason</option>
              </select>
            </div>

            {error && (
              <div className="checkout-error-banner" role="alert">
                <span>{error}</span>
              </div>
            )}

            <div className="checkout-modal-footer">
              <button
                type="button"
                className="checkout-btn-cancel"
                onClick={onClose}
                disabled={submitting}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="checkout-btn-primary btn-primary-orange"
                disabled={!selectedOption}
              >
                Check out
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleFinalSubmit} noValidate className="checkout-modal-form">
            {selectedOption === "workday_complete" && (
              <div className="checkout-form-panel">
                <div className="form-field-header">
                  <label htmlFor="daily-work-summary" className="field-title">
                    What work have you done today? <span className="required-star">*</span>
                  </label>
                  <span
                    className="field-counter"
                    style={{ color: workSummary.trim().length >= 20 ? "#16a34a" : "#64748b" }}
                  >
                    {workSummary.trim().length} / 20 min
                  </span>
                </div>
                <textarea
                  id="daily-work-summary"
                  ref={workSummaryRef}
                  rows={4}
                  maxLength={2000}
                  placeholder="Describe the work completed today..."
                  value={workSummary}
                  onChange={(e) => {
                    setWorkSummary(e.target.value);
                    if (error) setError(null);
                  }}
                  disabled={submitting}
                  className="checkout-textarea"
                  required
                />

                <div className="collapsible-details-section">
                  <button
                    type="button"
                    className="collapsible-toggle"
                    onClick={() => setShowAdditional((prev) => !prev)}
                  >
                    <span>Additional details (Project / Blockers)</span>
                    {showAdditional ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                  </button>

                  {showAdditional && (
                    <div className="collapsible-content">
                      <div className="collapsible-field">
                        <label htmlFor="project-reference-input" className="collapsible-label">
                          Project or Task Reference (Optional)
                        </label>
                        <input
                          type="text"
                          id="project-reference-input"
                          placeholder="e.g. MM-PROJ-01, Sprint 4"
                          value={projectReference}
                          onChange={(e) => setProjectReference(e.target.value)}
                          disabled={submitting}
                          maxLength={255}
                          className="checkout-input"
                        />
                      </div>
                      <div className="collapsible-field">
                        <label htmlFor="blockers-input" className="collapsible-label">
                          Challenges or Blockers (Optional)
                        </label>
                        <textarea
                          id="blockers-input"
                          rows={2}
                          placeholder="Describe any obstacles encountered..."
                          value={blockers}
                          onChange={(e) => setBlockers(e.target.value)}
                          disabled={submitting}
                          maxLength={1000}
                          className="checkout-textarea"
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {selectedOption === "take_break" && (
              <div className="checkout-info-banner">
                <Coffee size={18} className="info-banner-icon" />
                <div>
                  <strong>Work session will be paused.</strong>
                  <p>Your elapsed work time is preserved. Click "Resume Work" on the dashboard when you return.</p>
                </div>
              </div>
            )}

            {(selectedOption === "leaving_early" || selectedOption === "other") && (
              <div className="checkout-form-panel">
                <div className="form-field-header">
                  <label htmlFor="checkout-note-input" className="field-title">
                    {selectedOption === "leaving_early" ? "Reason for leaving early" : "Please explain"}{" "}
                    <span className="required-star">*</span>
                  </label>
                  <span className="field-counter">{explanationNote.trim().length} / 3 min</span>
                </div>
                <textarea
                  id="checkout-note-input"
                  ref={explanationRef}
                  rows={3}
                  maxLength={500}
                  placeholder="Enter your reason before checking out..."
                  value={explanationNote}
                  onChange={(e) => {
                    setExplanationNote(e.target.value);
                    if (error) setError(null);
                  }}
                  disabled={submitting}
                  className="checkout-textarea"
                  required
                />
              </div>
            )}

            {error && (
              <div className="checkout-error-banner" role="alert">
                <span>{error}</span>
              </div>
            )}

            <div className="checkout-modal-footer">
              <button
                type="button"
                className="checkout-btn-cancel"
                onClick={() => {
                  setError(null);
                  setStep(1);
                }}
                disabled={submitting}
              >
                <ArrowLeft size={14} style={{ marginRight: 4, verticalAlign: "middle" }} /> Back
              </button>
              <button
                type="submit"
                className={`checkout-btn-primary ${selectedOption === "take_break" ? "btn-amber" : "btn-primary-orange"}`}
                disabled={submitting || !isStep2Ready}
                style={{ opacity: submitting || !isStep2Ready ? 0.55 : 1, cursor: submitting || !isStep2Ready ? "not-allowed" : "pointer" }}
              >
                {submitting ? (
                  <>
                    <Loader2 size={16} className="checkout-spinner" /> Processing...
                  </>
                ) : selectedOption === "take_break" ? (
                  "Start Break"
                ) : (
                  "Submit update & check out"
                )}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}