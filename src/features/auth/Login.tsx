import { useState, useEffect, type FormEvent } from "react";
import { Eye, EyeOff } from "lucide-react";
import { BrandMark } from "../../components/ui/BrandMark";

export interface LoginProps {
  onLogin: (identifier: string, password: string) => Promise<void>;
  onForgot: () => void;
  onRegister?: (inviteToken?: string) => void;
  initialIdentifier?: string;
}

export function Login({ onLogin, onForgot, onRegister, initialIdentifier }: LoginProps) {
  const [identifier, setIdentifier] = useState(initialIdentifier || "");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [showInviteBox, setShowInviteBox] = useState(false);
  const [inviteInput, setInviteInput] = useState("");

  useEffect(() => {
    setIdentifier(initialIdentifier || "");
    setPassword("");
  }, [initialIdentifier]);

  const isApplicationRef = identifier.trim().toUpperCase().startsWith("MM-APP-");

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await onLogin(identifier, password);
      setPassword("");
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "We couldn’t sign you in. Check your details and try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  function handleInviteProceed(event: FormEvent) {
    event.preventDefault();
    const raw = inviteInput.trim();
    if (!raw) return;

    let token = raw;
    try {
      const parsed = new URL(raw);
      token = parsed.searchParams.get("invite") || raw;
    } catch {
      // Raw token entered directly
    }

    if (onRegister) {
      onRegister(token);
    } else {
      window.location.href = `/?invite=${encodeURIComponent(token)}`;
    }
  }

  return (
    <main className="simple-auth-shell">
      <section className="simple-auth-card" aria-label="Sign in to MetaMinds">
        <div className="simple-auth-brand">
          <BrandMark />
        </div>

        <h1 className="simple-auth-title">Sign in</h1>
        <p className="simple-auth-subtitle">
          Enter your Email ID or Employee ID and password to continue.
        </p>

        <form onSubmit={submit} className="simple-auth-form" aria-busy={busy} autoComplete="off">
          <div className="simple-auth-field">
            <label htmlFor="login-identifier">Email ID or Employee ID</label>
            <input
              id="login-identifier"
              name="employee_portal_signin_id"
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              type="text"
              required
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder="e.g. you@metaminds.local or MM-2026-0001"
            />
          </div>

          <div className="simple-auth-field">
            <div className="simple-auth-label-row">
              <label htmlFor="login-password">Password</label>
              <button type="button" className="simple-auth-link" onClick={onForgot}>
                Forgot password?
              </button>
            </div>
            <div className="simple-auth-password-wrap">
              <input
                id="login-password"
                name="employee_portal_signin_pw"
                autoComplete="current-password"
                type={showPassword ? "text" : "password"}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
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

          {isApplicationRef && (
            <p className="simple-auth-hint" role="alert">
              That is an application reference. Sign in using your work email or the Employee ID from your approval email.
            </p>
          )}

          {error && (
            <div className="simple-auth-error" role="alert">
              {error}
            </div>
          )}

          <button type="submit" className="simple-auth-submit" disabled={busy}>
            {busy ? "Signing in..." : "Sign in"}
          </button>
        </form>

        <div className="simple-auth-footer">
          <span>New registration?</span>
          <button
            type="button"
            className="simple-auth-link-bold"
            onClick={() => {
              if (onRegister && !showInviteBox) {
                setShowInviteBox(true);
              } else {
                setShowInviteBox((prev) => !prev);
              }
            }}
          >
            Register now
          </button>
        </div>

        {showInviteBox && (
          <form onSubmit={handleInviteProceed} className="simple-invite-box">
            <label htmlFor="invite-token-input">Paste your HR invitation link or code</label>
            <div className="simple-invite-row">
              <input
                id="invite-token-input"
                type="text"
                required
                value={inviteInput}
                onChange={(e) => setInviteInput(e.target.value)}
                placeholder="Paste invitation link or token"
              />
              <button type="submit" className="simple-invite-btn">
                Continue
              </button>
            </div>
          </form>
        )}
      </section>
    </main>
  );
}