import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  CheckCircle2,
  Clock,
  ClockAlert,
  Gauge,
  Loader2,
  MessageSquareText,
  X,
} from "lucide-react";
import { api } from "../../services/api";
import type { CheckoutReason } from "../../types";

export type CheckOutOption = "workday_complete" | "leaving_early" | "other";

type AssignedCheckoutTask = {
  id: number;
  title: string;
  status: string;
  dueDate: string;
};

const COMPLETION_PRESETS = [
  { value: 0, label: "0% — Not started" },
  { value: 25, label: "25% — Just started" },
  { value: 50, label: "50% — Halfway completed" },
  { value: 75, label: "75% — Nearly completed" },
  { value: 90, label: "90% — Final verification" },
  { value: 100, label: "100% — Fully completed" },
] as const;

export interface CheckOutModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirmCheckout: (
    reason: CheckoutReason,
    note?: string,
    reportData?: {
      workSummary: string;
      workCompletionLevel?: number;
      assignedTaskId?: number | null;
    }
  ) => Promise<void>;
}

/**
 * Interactive single-step check-out dialog presenting session-ending option cards, assigned-work completion level, and contextual validation.
 */
export function CheckOutModal({
  isOpen,
  onClose,
  onConfirmCheckout,
}: CheckOutModalProps) {
  const [selectedOption, setSelectedOption] = useState<CheckOutOption>("workday_complete");
  const [workSummary, setWorkSummary] = useState("");
  const [explanationNote, setExplanationNote] = useState("");
  const [workCompletionLevel, setWorkCompletionLevel] = useState<number>(100);
  const [assignedTasks, setAssignedTasks] = useState<AssignedCheckoutTask[]>([]);
  const [selectedTaskId, setSelectedTaskId] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const dialogRef = useRef<HTMLDivElement>(null);
  const workSummaryRef = useRef<HTMLTextAreaElement>(null);
  const explanationRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (isOpen) {
      setSelectedOption("workday_complete");
      setWorkSummary("");
      setExplanationNote("");
      setWorkCompletionLevel(100);
      setSelectedTaskId("");
      setError(null);
      setSubmitting(false);
      api<AssignedCheckoutTask[]>("/api/tasks?scope=mine")
        .then((rows) => {
          const openRows = rows.filter((row) => row.status !== "completed");
          setAssignedTasks(openRows);
        })
        .catch(() => setAssignedTasks([]));
      setTimeout(() => {
        workSummaryRef.current?.focus();
      }, 60);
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
    if (!isOpen) return;
    setError(null);
    if (selectedOption === "workday_complete") {
      setTimeout(() => workSummaryRef.current?.focus(), 50);
    } else if (selectedOption === "leaving_early" || selectedOption === "other") {
      setTimeout(() => explanationRef.current?.focus(), 50);
    }
  }, [selectedOption, isOpen]);

  if (!isOpen) return null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;

    setError(null);

    if (selectedOption === "workday_complete") {
      const trimmed = workSummary.trim();
      if (!trimmed) {
        setError("Please provide a summary of what you worked on today.");
        workSummaryRef.current?.focus();
        return;
      }
      if (trimmed.length < 20) {
        setError(`Work summary must be at least 20 characters (currently ${trimmed.length}). Please summarize your tasks.`);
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
          workCompletionLevel,
          assignedTaskId: selectedTaskId ? Number(selectedTaskId) : null,
        });
        onClose();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Unable to complete workday.");
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (selectedOption === "leaving_early") {
      const trimmed = explanationNote.trim();
      if (!trimmed) {
        setError("Please provide a reason for ending your shift early.");
        explanationRef.current?.focus();
        return;
      }
      if (trimmed.length < 3) {
        setError("Reason must be at least 3 characters.");
        explanationRef.current?.focus();
        return;
      }
      if (trimmed.length > 500) {
        setError("Reason cannot exceed 500 characters.");
        return;
      }

      setSubmitting(true);
      try {
        await onConfirmCheckout("leaving_early", trimmed, {
          workSummary: "",
          workCompletionLevel,
          assignedTaskId: selectedTaskId ? Number(selectedTaskId) : null,
        });
        onClose();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Unable to submit departure reason.");
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (selectedOption === "other") {
      const trimmed = explanationNote.trim();
      if (!trimmed) {
        setError("Please provide an explanation for ending your session.");
        explanationRef.current?.focus();
        return;
      }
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
        await onConfirmCheckout("other", trimmed, {
          workSummary: "",
          workCompletionLevel,
          assignedTaskId: selectedTaskId ? Number(selectedTaskId) : null,
        });
        onClose();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Unable to submit explanation.");
      } finally {
        setSubmitting(false);
      }
    }
  }

  const options: Array<{
    id: CheckOutOption;
    title: string;
    description: string;
    icon: typeof CheckCircle2;
  }> = [
    {
      id: "workday_complete",
      title: "Workday Complete",
      description: "Finish your shift and submit today's work summary.",
      icon: CheckCircle2,
    },
    {
      id: "leaving_early",
      title: "Leaving Early",
      description: "End your shift before your scheduled finishing time.",
      icon: ClockAlert,
    },
    {
      id: "other",
      title: "Other Reason",
      description: "Finish your session with an additional explanation.",
      icon: MessageSquareText,
    },
  ];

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
        aria-describedby="checkout-modal-desc"
        ref={dialogRef}
      >
        <div className="checkout-modal-header">
          <div className="checkout-header-left">
            <div className="checkout-header-icon-wrap" aria-hidden="true">
              <Clock size={20} className="checkout-clock-icon" />
            </div>
            <div>
              <h2 id="checkout-modal-title" className="checkout-title">
                How would you like to end your session?
              </h2>
              <p id="checkout-modal-desc" className="checkout-subtitle">
                Choose your next step and keep your attendance record accurate.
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

        <form onSubmit={handleSubmit} noValidate className="checkout-modal-form">
          <div className="checkout-cards-group" role="radiogroup" aria-label="Ending options">
            {options.map((opt) => {
              const Icon = opt.icon;
              const isSelected = selectedOption === opt.id;
              return (
                <label
                  key={opt.id}
                  className={`checkout-card ${isSelected ? "selected" : ""}`}
                  htmlFor={`checkout-opt-${opt.id}`}
                >
                  <input
                    type="radio"
                    id={`checkout-opt-${opt.id}`}
                    name="checkout-session-option"
                    value={opt.id}
                    checked={isSelected}
                    onChange={() => {
                      setSelectedOption(opt.id);
                      setError(null);
                    }}
                    className="sr-only"
                    disabled={submitting}
                  />
                  <div className={`checkout-card-icon ${isSelected ? "icon-active" : ""}`} aria-hidden="true">
                    <Icon size={20} />
                  </div>
                  <div className="checkout-card-content">
                    <div className="checkout-card-title-row">
                      <span className="checkout-card-title">{opt.title}</span>
                    </div>
                    <span className="checkout-card-desc">{opt.description}</span>
                  </div>
                  <div className={`checkout-card-radio ${isSelected ? "radio-checked" : ""}`} aria-hidden="true">
                    {isSelected && <span className="radio-inner-dot" />}
                  </div>
                </label>
              );
            })}
          </div>

          {selectedOption === "workday_complete" && (
            <div className="checkout-form-panel">
              <div className="form-field-header">
                <label htmlFor="daily-work-summary" className="field-title">
                  What did you work on today? <span className="required-star">*</span>
                </label>
                <span className="field-counter" style={{ color: workSummary.trim().length >= 20 ? "#16a34a" : "#64748b" }}>
                  {workSummary.length} / 2,000 (min 20)
                </span>
              </div>
              <p className="field-hint">
                Summarize the tasks, progress, and accomplishments from your workday. Your report will be available to authorized company management.
              </p>
              <textarea
                id="daily-work-summary"
                ref={workSummaryRef}
                rows={4}
                maxLength={2000}
                placeholder="Example: Completed the employee dashboard UI, fixed attendance chart issues, tested the login workflow, and updated project components."
                value={workSummary}
                onChange={(e) => {
                  setWorkSummary(e.target.value);
                  if (error) setError(null);
                }}
                disabled={submitting}
                className="checkout-textarea"
                required
              />
            </div>
          )}

          {selectedOption === "leaving_early" && (
            <div className="checkout-form-panel">
              <div className="form-field-header">
                <label htmlFor="checkout-early-reason" className="field-title">
                  Reason for leaving early <span className="required-star">*</span>
                </label>
                <span className="field-counter">{explanationNote.length} / 500</span>
              </div>
              <textarea
                id="checkout-early-reason"
                ref={explanationRef}
                rows={2}
                maxLength={500}
                placeholder="Briefly explain why you're ending your shift early."
                value={explanationNote}
                onChange={(e) => {
                  setExplanationNote(e.target.value);
                  if (error) setError(null);
                }}
                disabled={submitting}
                className="checkout-textarea"
                required
              />
              <p className="field-hint-policy">
                Leaving early records your checkout reason. It does not automatically apply salary deductions or unapproved absences.
              </p>
            </div>
          )}

          {selectedOption === "other" && (
            <div className="checkout-form-panel">
              <div className="form-field-header">
                <label htmlFor="checkout-other-reason" className="field-title">
                  Please explain <span className="required-star">*</span>
                </label>
                <span className="field-counter">{explanationNote.length} / 500</span>
              </div>
              <textarea
                id="checkout-other-reason"
                ref={explanationRef}
                rows={2}
                maxLength={500}
                placeholder="Briefly describe why you're ending this work session."
                value={explanationNote}
                onChange={(e) => {
                  setExplanationNote(e.target.value);
                  if (error) setError(null);
                }}
                disabled={submitting}
                className="checkout-textarea"
                required
              />
              <p className="field-hint-policy">
                Required for company attendance records and management review.
              </p>
            </div>
          )}

          <div className="checkout-completion-panel">
            <div className="checkout-completion-head">
              <label htmlFor="checkout-completion-level" className="checkout-completion-label">
                <Gauge size={16} aria-hidden="true" />
                <span>Level of work completed (assigned work)</span>
              </label>
              <strong className="checkout-completion-badge">{workCompletionLevel}%</strong>
            </div>

            {assignedTasks.length > 0 && (
              <label className="checkout-completion-task-field">
                <span>Assigned task (optional)</span>
                <select
                  id="checkout-assigned-task"
                  value={selectedTaskId}
                  onChange={(e) => setSelectedTaskId(e.target.value)}
                  disabled={submitting}
                  className="checkout-select"
                >
                  <option value="">Overall assigned work today</option>
                  {assignedTasks.map((task) => (
                    <option key={task.id} value={String(task.id)}>
                      {task.title}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <div className="checkout-completion-controls">
              <div className="checkout-volume-wrap">
                <input
                  id="checkout-completion-volume"
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={workCompletionLevel}
                  onChange={(e) => setWorkCompletionLevel(Number(e.target.value))}
                  disabled={submitting}
                  aria-label="Assigned work completion volume"
                  className="checkout-volume-slider"
                  style={{
                    background: `linear-gradient(90deg, #2563eb 0%, #3b82f6 ${workCompletionLevel}%, #e2e8f0 ${workCompletionLevel}%, #e2e8f0 100%)`,
                  }}
                />
                <div className="checkout-volume-ticks" aria-hidden="true">
                  <span>0%</span>
                  <span>25%</span>
                  <span>50%</span>
                  <span>75%</span>
                  <span>100%</span>
                </div>
              </div>

              <select
                id="checkout-completion-level"
                value={String(workCompletionLevel)}
                onChange={(e) => setWorkCompletionLevel(Number(e.target.value))}
                disabled={submitting}
                aria-label="Work completion level dropdown"
                className="checkout-select checkout-level-select"
              >
                {!COMPLETION_PRESETS.some((p) => p.value === workCompletionLevel) && (
                  <option value={String(workCompletionLevel)}>
                    {workCompletionLevel}% — Custom completion
                  </option>
                )}
                {COMPLETION_PRESETS.map((preset) => (
                  <option key={preset.value} value={String(preset.value)}>
                    {preset.label}
                  </option>
                ))}
              </select>
            </div>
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
              disabled={submitting}
            >
              {submitting ? (
                <>
                  <Loader2 size={16} className="checkout-spinner" /> Processing...
                </>
              ) : selectedOption === "workday_complete" ? (
                "Submit Report & Check Out"
              ) : selectedOption === "leaving_early" ? (
                "Submit Reason & Check Out"
              ) : (
                "Submit & Check Out"
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
