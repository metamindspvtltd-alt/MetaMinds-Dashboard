import { useState, useEffect, type FormEvent } from "react";
import { Eye, EyeOff, LogIn } from "lucide-react";
import { BrandMark } from "../../components/ui/BrandMark";
import { AuthShellBackgroundIcons } from "../../components/layout";
import type { LoginResult } from "../../App";

export interface LoginProps {
  onLogin: (identifier: string, password: string) => Promise<LoginResult>;
  onForgot: () => void;
  onRegister?: (inviteToken?: string) => void;
  initialIdentifier?: string;
}

export function Login({ onLogin, onForgot, initialIdentifier }: LoginProps) {
  const [identifier, setIdentifier] = useState(initialIdentifier || "");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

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

  return (
    <main className="simple-auth-shell">
      <AuthShellBackgroundIcons />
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
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              type="text"
              required
              enterKeyHint="next"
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
                enterKeyHint="done"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
              />
              <button
                type="button"
                className="simple-auth-eye"
                aria-pressed={showPassword}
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
            <LogIn size={18} aria-hidden="true" />
            <span>{busy ? "Signing in..." : "Sign in"}</span>
          </button>
        </form>
      </section>
    </main>
  );
}
