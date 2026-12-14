import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import sceneUrl from '../assets/scifi_control_room.jpg';
import { TurnstileWidget } from '../components/auth/TurnstileWidget';
import {
  EyeIcon,
  LockIcon,
  LogInIcon,
  RefreshCcwIcon,
  ShieldCheckIcon,
} from '../components/login/icons';
import { SceneOverlay, type AuthTab } from '../components/login/SceneOverlay';
import { apiRequest } from '../lib/apiClient';
import { classifyAuthError, validateResetPasswordSubmission } from '../lib/authLogic';
import {
  captureAndScrubResetTokenFromUrl,
  clearCapturedResetToken,
  getCapturedResetTokenState,
} from '../lib/resetTokenStore';
import '../styles/auth.css';
import type { AuthResetPasswordData } from '../types/api';

const TURNSTILE_SITE_KEY = (
  (import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined) ?? ''
).trim();

export default function ResetPasswordPage() {
  const navigate = useNavigate();

  const [token, setToken] = useState('');
  const [hasFragmentToken, setHasFragmentToken] = useState(false);
  const [showManualTokenField, setShowManualTokenField] = useState(true);
  const [queryTokenRejected, setQueryTokenRejected] = useState(false);

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileResetSignal, setTurnstileResetSignal] = useState(0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isResetSuccess, setIsResetSuccess] = useState(false);
  const [needsNewLink, setNeedsNewLink] = useState(false);
  const [message, setMessage] = useState<{
    kind: 'error' | 'info' | 'warn';
    text: string;
  } | null>(null);

  const isMountedRef = useRef(true);
  const submittingRef = useRef(false);

  useEffect(() => {
    isMountedRef.current = true;
    captureAndScrubResetTokenFromUrl();
    const captured = getCapturedResetTokenState();

    if (captured.token) {
      setToken(captured.token);
      setHasFragmentToken(true);
      setShowManualTokenField(false);
    }
    if (captured.queryTokenRejected) {
      setQueryTokenRejected(true);
      setShowManualTokenField(true);
    }

    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const handleSceneNavigate = (tab: AuthTab) => {
    const target =
      tab === 'register'
        ? '/register'
        : tab === 'forgot'
          ? '/forgot-password'
          : '/login';
    navigate(target);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submittingRef.current || isResetSuccess) return;

    setMessage(null);
    setNeedsNewLink(false);

    const check = validateResetPasswordSubmission({
      token,
      password,
      confirmPassword,
      turnstileSiteKey: TURNSTILE_SITE_KEY,
      turnstileToken,
    });

    if (!check.ok) {
      setMessage({ kind: 'error', text: check.message });
      return;
    }

    submittingRef.current = true;
    setIsSubmitting(true);

    try {
      await apiRequest<AuthResetPasswordData>('/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify(check.payload),
      });

      if (!isMountedRef.current) return;

      clearCapturedResetToken();
      setToken('');
      setPassword('');
      setConfirmPassword('');
      setTurnstileToken('');
      setTurnstileResetSignal((prev) => prev + 1);
      setIsResetSuccess(true);
      setMessage({
        kind: 'info',
        text: 'Your password has been updated and all previous sessions have been revoked. Please log in with your new password.',
      });
    } catch (err) {
      if (!isMountedRef.current) return;

      const classified = classifyAuthError(err);
      const isConflictOrTokenError =
        classified.status === 409 ||
        (classified.status === 400 && /token|expired|invalid/i.test(classified.message));

      if (isConflictOrTokenError) {
        setNeedsNewLink(true);
      }

      if (classified.status === 409) {
        clearCapturedResetToken();
        setHasFragmentToken(false);
        setShowManualTokenField(true);
      }

      setPassword('');
      setConfirmPassword('');
      setTurnstileToken('');
      setTurnstileResetSignal((prev) => prev + 1);

      setMessage({
        kind: classified.status === 503 ? 'warn' : 'error',
        text: classified.message,
      });
    } finally {
      submittingRef.current = false;
      if (isMountedRef.current) {
        setIsSubmitting(false);
      }
    }
  };

  return (
    <main className="rh-page">
      <div className="rh-backdrop" aria-hidden="true" />
      <div className="rh-column">
        <img
          className="rh-scene-img"
          src={sceneUrl}
          alt=""
          width={768}
          height={1376}
          fetchPriority="high"
          decoding="async"
        />
        <SceneOverlay onNavigate={handleSceneNavigate} />

        <section className="rh-card-wrap" aria-label="Complete Password Reset">
          <div className="rh-card">
            <div className="rh-card-inner">
              <div className="rh-tabs" role="navigation" aria-label="Account navigation">
                <Link to="/login" className="rh-tab">
                  <span>Login</span>
                </Link>
                <Link to="/forgot-password" className="rh-tab">
                  <RefreshCcwIcon />
                  <span>New Link</span>
                </Link>
                <span className="rh-tab" aria-selected="true" role="tab">
                  <span>Reset</span>
                </span>
              </div>

              <h1 className="rh-heading">
                Set New <em>Password</em>
              </h1>
              <p className="rh-sub">
                <span>Single-use 30-minute recovery verification</span>
              </p>

              {isResetSuccess ? (
                <div className="rh-form">
                  {message && (
                    <p role="status" className="rh-msg rh-msg-info">
                      {message.text}
                    </p>
                  )}
                  <Link
                    to="/login"
                    className="rh-primary"
                    style={{ display: 'block', textDecoration: 'none' }}
                  >
                    <span className="rh-primary-inner">
                      <LogInIcon />
                      <span>Proceed to Login</span>
                      <span className="rh-primary-stripes" aria-hidden="true" />
                    </span>
                  </Link>
                </div>
              ) : (
                <form className="rh-form" onSubmit={handleSubmit} noValidate>
                  {queryTokenRejected && (
                    <p role="alert" className="rh-msg rh-msg-warn">
                      Query-string tokens (?token=) are rejected for security. Please use the email
                      link fragment or paste your Recovery Token below.
                    </p>
                  )}

                  {hasFragmentToken && !showManualTokenField && (
                    <div className="rh-msg rh-msg-info">
                      Recovery link verified and scrubbed from browser URL.{' '}
                      <button
                        type="button"
                        className="rh-inline-link"
                        style={{ background: 'transparent', border: 0, cursor: 'pointer' }}
                        onClick={() => setShowManualTokenField(true)}
                      >
                        Enter token manually
                      </button>
                    </div>
                  )}

                  {showManualTokenField && (
                    <label className="rh-field">
                      <span className="rh-field-icon">
                        <RefreshCcwIcon />
                      </span>
                      <span className="sr-only">Recovery Token</span>
                      <input
                        className="rh-input"
                        type="text"
                        placeholder="Paste Recovery Token from email"
                        autoComplete="off"
                        spellCheck={false}
                        value={token}
                        disabled={isSubmitting}
                        onChange={(e) => setToken(e.target.value)}
                      />
                    </label>
                  )}

                  <label className="rh-field">
                    <span className="rh-field-icon">
                      <LockIcon className="rh-icon-lock" />
                    </span>
                    <span className="sr-only">New Password</span>
                    <input
                      className="rh-input"
                      type={showPassword ? 'text' : 'password'}
                      placeholder="New Password (8-128 chars)"
                      autoComplete="new-password"
                      value={password}
                      disabled={isSubmitting}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                    <button
                      type="button"
                      className="rh-eye"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      aria-pressed={showPassword}
                      disabled={isSubmitting}
                      onClick={(e) => {
                        e.preventDefault();
                        setShowPassword((prev) => !prev);
                      }}
                    >
                      <EyeIcon visible={showPassword} />
                    </button>
                  </label>

                  <label className="rh-field">
                    <span className="rh-field-icon">
                      <LockIcon className="rh-icon-lock" />
                    </span>
                    <span className="sr-only">Confirm New Password</span>
                    <input
                      className="rh-input"
                      type={showConfirmPassword ? 'text' : 'password'}
                      placeholder="Confirm New Password"
                      autoComplete="new-password"
                      value={confirmPassword}
                      disabled={isSubmitting}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                    />
                    <button
                      type="button"
                      className="rh-eye"
                      aria-label={showConfirmPassword ? 'Hide password' : 'Show password'}
                      aria-pressed={showConfirmPassword}
                      disabled={isSubmitting}
                      onClick={(e) => {
                        e.preventDefault();
                        setShowConfirmPassword((prev) => !prev);
                      }}
                    >
                      <EyeIcon visible={showConfirmPassword} />
                    </button>
                  </label>

                  <div className="rh-turnstile">
                    <TurnstileWidget
                      siteKey={TURNSTILE_SITE_KEY}
                      resetSignal={turnstileResetSignal}
                      onTokenChange={setTurnstileToken}
                    />
                  </div>

                  <button type="submit" className="rh-primary" disabled={isSubmitting}>
                    <span className="rh-primary-inner">
                      <LogInIcon />
                      <span>{isSubmitting ? 'Updating Password...' : 'Reset Password'}</span>
                      <span className="rh-primary-stripes" aria-hidden="true" />
                    </span>
                  </button>

                  {message && (
                    <p role="alert" className={`rh-msg rh-msg-${message.kind}`}>
                      {message.text}
                    </p>
                  )}

                  {needsNewLink && (
                    <div className="rh-row" style={{ justifyContent: 'center' }}>
                      <Link to="/forgot-password" className="rh-inline-link">
                        Request a New Password Reset Link →
                      </Link>
                    </div>
                  )}
                </form>
              )}
            </div>
          </div>

          <footer className="rh-footer">
            <span className="rh-footer-item">
              <ShieldCheckIcon />
              Secure &amp; Trusted
            </span>
            <span className="rh-footer-sep" aria-hidden="true" />
            <span className="rh-footer-item">
              Powered by <strong>ReviewHub</strong>
            </span>
          </footer>

          <div className="rh-bottom-nav">
            <Link to="/login" className="rh-bottom-link">
              ← Back to Login
            </Link>
            <span className="rh-bottom-legal">
              <Link to="/forgot-password">Forgot Password</Link> ·{' '}
              <Link to="/privacy">Privacy</Link>
            </span>
          </div>
        </section>
      </div>
    </main>
  );
}
