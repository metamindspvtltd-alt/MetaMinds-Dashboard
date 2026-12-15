import { useState, useEffect, type FormEvent } from "react";
import { ArrowLeft, Eye, EyeOff } from "lucide-react";
import { api } from "../../services/api";
import { BrandMark } from "../../components/ui/BrandMark";

export interface PasswordResetProps {
  token?: string;
  onDone: () => void;
  onBack: () => void;
}

export function PasswordReset({ token, onDone, onBack }: PasswordResetProps) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [emailStatus, setEmailStatus] = useState<
    "checking" | "configured" | "not-configured" | "unavailable"
  >("checking");

  useEffect(() => {
    if (token) return;
    let active = true;
    api<{ emailConfigured: boolean }>("/api/health")
      .then((status) => {
        if (active) setEmailStatus(status.emailConfigured ? "configured" : "not-configured");
      })
      .catch(() => {
        if (active) setEmailStatus("unavailable");
      });
    return () => {
      active = false;
    };
  }, [token]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setError("");
    setMessage("");

    if (!token) {
      const normalizedEmail = email.trim();
      if (!normalizedEmail) {
        setError("Work email is required.");
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
        setError("Enter a valid work email address.");
        return;
      }
      setEmail(normalizedEmail);
    }

    if (token && password !== confirm) {
      setError("Passwords do not match.");
      return;
    }

    setBusy(true);
    try {
      if (token) {
        const result = await api<{ message: string }>("/api/auth/password-reset", {
          method: "POST",
          body: JSON.stringify({ token, password }),
        });
        window.history.replaceState({}, "", window.location.pathname);
        setMessage(result.message);
        setPassword("");
        setConfirm("");
      } else {
        const result = await api<{ message: string }>("/api/auth/password-reset/request", {
          method: "POST",
          body: JSON.stringify({ email: email.trim() }),
        });
        setMessage(result.message);
      }
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Password reset could not be completed.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="simple-auth-shell">
      <section
        className="simple-auth-card"
        aria-label={token ? "Choose a new password" : "Reset your password"}
      >
        <div className="simple-auth-brand">
          <BrandMark />
        </div>

        <h1 className="simple-auth-title">
          {token ? "Set new password" : "Reset your password"}
        </h1>
        <p className="simple-auth-subtitle">
          {token
            ? "Create a strong new password (at least 12 characters)."
            : "Enter your work email and we'll send you a one-time password reset link."}
        </p>

        {!token && emailStatus === "not-configured" && (
          <p className="simple-auth-hint" style={{ marginBottom: 14 }} role="status">
            Email delivery is not configured yet. Contact your administrator if you need help resetting your password.
          </p>
        )}

        {message ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div
              style={{
                padding: "12px 14px",
                borderRadius: "10px",
                background: "#f0fdf4",
                border: "1px solid #bbf7d0",
                color: "#166534",
                fontSize: "13px",
                lineHeight: 1.5,
              }}
              role="status"
            >
              {message} Check your inbox and spam folder for the reset link.
            </div>

            <button
              type="button"
              className="simple-auth-submit"
              onClick={() => {
                if (token) window.history.replaceState({}, "", window.location.pathname);
                onDone();
              }}
            >
              Return to sign in
            </button>
          </div>
        ) : (
          <form className="simple-auth-form" noValidate onSubmit={submit} aria-busy={busy}>
            {token ? (
              <>
                <div className="simple-auth-field">
                  <label htmlFor="reset-new-password">New password</label>
                  <div className="simple-auth-password-wrap">
                    <input
                      id="reset-new-password"
                      required
                      minLength={12}
                      maxLength={256}
                      type={showPassword ? "text" : "password"}
                      autoComplete="new-password"
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        setError("");
                      }}
                      placeholder="Minimum 12 characters"
                    />
                    <button
                      type="button"
                      className="simple-auth-eye"
                      aria-label={showPassword ? "Hide password" : "Show password"}
                      onClick={() => setShowPassword((prev) => !prev)}
                    >
                      {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                </div>

                <div className="simple-auth-field">
                  <label htmlFor="reset-confirm-password">Confirm new password</label>
                  <div className="simple-auth-password-wrap">
                    <input
                      id="reset-confirm-password"
                      required
                      minLength={12}
                      maxLength={256}
                      type={showConfirm ? "text" : "password"}
                      autoComplete="new-password"
                      value={confirm}
                      onChange={(e) => {
                        setConfirm(e.target.value);
                        setError("");
                      }}
                      placeholder="Re-enter your new password"
                    />
                    <button
                      type="button"
                      className="simple-auth-eye"
                      aria-label={showConfirm ? "Hide password" : "Show password"}
                      onClick={() => setShowConfirm((prev) => !prev)}
                    >
                      {showConfirm ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <div className="simple-auth-field">
                <label htmlFor="reset-email">Work email</label>
                <input
                  id="reset-email"
                  required
                  maxLength={254}
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setError("");
                  }}
                  placeholder="name@metamindspvtltd.in"
                />
              </div>
            )}

            {error && (
              <div className="simple-auth-error" role="alert">
                {error}
              </div>
            )}

            <button type="submit" className="simple-auth-submit" disabled={busy}>
              {busy ? "Please wait..." : token ? "Update password" : "Send reset link"}
            </button>
          </form>
        )}

        <div className="simple-auth-footer">
          <button
            type="button"
            className="simple-auth-link-bold"
            style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
            onClick={() => {
              if (token) window.history.replaceState({}, "", window.location.pathname);
              (message ? onDone : onBack)();
            }}
          >
            <ArrowLeft size={15} />
            <span>Back to sign in</span>
          </button>
        </div>
      </section>
    </main>
  );
}