import { useState, useEffect, type FormEvent } from "react";
import { AlertTriangle, ArrowLeft, Copy, Eye, EyeOff, KeyRound, LogIn, ShieldCheck } from "lucide-react";
import { BrandMark } from "../../components/ui/BrandMark";
import { AuthShellBackgroundIcons } from "../../components/layout";
import { api } from "../../services/api";
import type { User } from "../../types";
import type { AuthenticatorChallenge, LoginResult } from "../../App";

export interface LoginProps {
  onLogin: (identifier: string, password: string) => Promise<LoginResult>;
  onAuthenticatorSuccess: (user: User) => void;
  onForgot: () => void;
  onRegister?: (inviteToken?: string) => void;
  initialIdentifier?: string;
}

export function Login({ onLogin, onAuthenticatorSuccess, onForgot, initialIdentifier }: LoginProps) {
  const [identifier, setIdentifier] = useState(initialIdentifier || "");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const [mfaChallenge, setMfaChallenge] = useState<AuthenticatorChallenge | null>(null);
  const [authenticatorEmail, setAuthenticatorEmail] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [keyCopied, setKeyCopied] = useState(false);

  useEffect(() => {
    setIdentifier(initialIdentifier || "");
    setPassword("");
    setMfaChallenge(null);
    setAuthenticatorEmail("");
    setTotpCode("");
  }, [initialIdentifier]);

  const isApplicationRef = identifier.trim().toUpperCase().startsWith("MM-APP-");
  const normalizedAuthEmail = authenticatorEmail.trim().toLowerCase();
  const expectedAuthEmail = (mfaChallenge?.expectedEmail || "").trim().toLowerCase();
  const hasEmailMismatch = Boolean(mfaChallenge && normalizedAuthEmail && normalizedAuthEmail !== expectedAuthEmail);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const outcome = await onLogin(identifier, password);
      setPassword("");
      if ("authenticatorRequired" in outcome && outcome.authenticatorRequired) {
        setMfaChallenge(outcome);
        setAuthenticatorEmail(outcome.expectedEmail);
        setTotpCode("");
      }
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

  async function submitAuthenticator(event: FormEvent) {
    event.preventDefault();
    if (busy || !mfaChallenge) return;
    if (hasEmailMismatch || !normalizedAuthEmail) {
      setError(
        `Warning: Use the exact same email given to the company (${mfaChallenge.expectedEmail}). Authenticator email must match.`,
      );
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await api<{ user: User; csrfToken: string }>("/api/auth/login/authenticator", {
        method: "POST",
        body: JSON.stringify({
          challengeToken: mfaChallenge.challengeToken,
          authenticatorEmail: authenticatorEmail.trim(),
          code: totpCode.trim(),
        }),
      });
      setMfaChallenge(null);
      setTotpCode("");
      onAuthenticatorSuccess(result.user);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Authenticator verification failed.");
    } finally {
      setBusy(false);
    }
  }

  async function copySetupKey() {
    if (!mfaChallenge?.manualKey) return;
    try {
      await navigator.clipboard.writeText(mfaChallenge.manualKey);
      setKeyCopied(true);
      window.setTimeout(() => setKeyCopied(false), 2000);
    } catch {}
  }

  return (
    <main className="simple-auth-shell">
      <AuthShellBackgroundIcons />
      <section
        className={`simple-auth-card ${
          mfaChallenge
            ? mfaChallenge.setupRequired
              ? "simple-auth-card-mfa simple-auth-card-mfa-setup"
              : "simple-auth-card-mfa"
            : ""
        }`}
        aria-label="Sign in to MetaMinds"
      >
        {mfaChallenge ? (
          <div className={`mfa-shell ${mfaChallenge.setupRequired ? "is-setup" : "is-verify"}`}>
            <header className="mfa-header">
              <div className="mfa-header-top">
                <div className="simple-auth-brand mfa-brand-compact">
                  <BrandMark />
                </div>
                <span className="mfa-hours-pill">
                  <ShieldCheck size={14} /> Authenticator Verification
                </span>
              </div>
              <div className="mfa-header-copy">
                <h1 className="simple-auth-title mfa-title">
                  {mfaChallenge.setupRequired ? "Connect Authenticator App" : "Verify Your Identity"}
                </h1>
                <p className="simple-auth-subtitle mfa-subtitle">
                  {mfaChallenge.setupRequired
                    ? "Link Google or Microsoft Authenticator to protect your account on every sign-in."
                    : "Enter the 6-digit verification code from your authenticator app to continue."}
                </p>
              </div>
            </header>

            <div className={`mfa-workspace ${mfaChallenge.setupRequired ? "is-two-col" : ""}`}>
              {mfaChallenge.setupRequired && mfaChallenge.qrSvg && (
                <div className="mfa-setup-panel">
                  <div className="mfa-setup-top">
                    <div className="mfa-qr-wrap">
                      <img
                        src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(mfaChallenge.qrSvg)}`}
                        alt="Scan QR code in Google or Microsoft Authenticator"
                        className="mfa-qr-img"
                      />
                    </div>
                    <div className="mfa-setup-steps">
                      <strong>Quick Setup</strong>
                      <ol>
                        <li>Open <b>Google</b> or <b>Microsoft Authenticator</b>.</li>
                        <li>Tap <b>+ Add account</b> and scan this QR code.</li>
                        <li>Enter the 6-digit code on the right to finish.</li>
                      </ol>
                    </div>
                  </div>
                  {mfaChallenge.manualKey && (
                    <div className="mfa-key-block">
                      <span className="mfa-key-label">Manual setup key</span>
                      <div className="mfa-key-row">
                        <code>{mfaChallenge.manualKey}</code>
                        <button type="button" className="mfa-copy-btn" onClick={() => void copySetupKey()}>
                          <Copy size={13} /> {keyCopied ? "Copied" : "Copy key"}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="mfa-verify-panel">
                <div className={`mfa-warning-banner ${hasEmailMismatch ? "is-danger" : ""}`} role="alert">
                  <AlertTriangle size={15} />
                  <span>
                    {hasEmailMismatch
                      ? `Warning: Authenticator email does not match your company email (${mfaChallenge.expectedEmail}).`
                      : `Important: Use your company email (${mfaChallenge.expectedEmail}) inside your Authenticator app.`}
                  </span>
                </div>

                <form onSubmit={submitAuthenticator} className="simple-auth-form mfa-form" aria-busy={busy} autoComplete="off">
                  <div className="simple-auth-field">
                    <label htmlFor="mfa-auth-email">Authenticator Account Email</label>
                    <input
                      id="mfa-auth-email"
                      type="email"
                      required
                      value={authenticatorEmail}
                      onChange={(e) => {
                        setAuthenticatorEmail(e.target.value);
                        setError("");
                      }}
                      placeholder={mfaChallenge.expectedEmail}
                    />
                  </div>

                  <div className="simple-auth-field">
                    <label htmlFor="mfa-totp-code">6-Digit Authenticator Code</label>
                    <div className="simple-auth-password-wrap">
                      <input
                        id="mfa-totp-code"
                        className="mfa-code-input"
                        type="text"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        pattern="\d{6}"
                        maxLength={6}
                        required
                        value={totpCode}
                        onChange={(e) => {
                          setTotpCode(e.target.value.replace(/\D/g, "").slice(0, 6));
                          setError("");
                        }}
                        placeholder="000000"
                      />
                    </div>
                  </div>

                  {error && (
                    <div className="simple-auth-error" role="alert">
                      {error}
                    </div>
                  )}

                  <div className="mfa-actions">
                    <button type="submit" className="simple-auth-submit mfa-submit-btn" disabled={busy || totpCode.length !== 6}>
                      <KeyRound size={17} aria-hidden="true" />
                      <span>{busy ? "Verifying code..." : "Verify & Sign in"}</span>
                    </button>

                    <button
                      type="button"
                      className="mfa-back-btn"
                      onClick={() => {
                        setMfaChallenge(null);
                        setError("");
                        setTotpCode("");
                      }}
                    >
                      <ArrowLeft size={14} /> Use a different account
                    </button>
                  </div>
                </form>
              </div>
            </div>
          </div>
        ) : (
          <>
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
          </>
        )}
      </section>
    </main>
  );
}