import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { apiRequest } from '../../lib/apiClient';
import {
  classifyAuthError,
  mapBackendUserRole,
  resolvePostLoginRedirect,
  validateForgotPasswordSubmission,
  validateLoginSubmission,
  validateRegisterSubmission,
} from '../../lib/authLogic';
import type { AuthForgotPasswordData } from '../../types/api';
import { TurnstileWidget } from '../auth/TurnstileWidget';
import {
  ChevronRightIcon,
  EyeIcon,
  GitHubIcon,
  GoogleIcon,
  LockIcon,
  LogInIcon,
  MailSolidIcon,
  PencilLineIcon,
  RefreshCcwIcon,
  ShieldCheckIcon,
  UserIcon,
} from './icons';
import type { AuthTab } from './SceneOverlay';

interface AuthRouteState {
  from?: string;
}

const TURNSTILE_SITE_KEY = (
  (import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined) ?? ''
).trim();

function Field({
  icon,
  label,
  type,
  autoComplete,
  value,
  disabled,
  onChange,
  trailing,
}: {
  icon: ReactNode;
  label: string;
  type: string;
  autoComplete: string;
  value: string;
  disabled?: boolean;
  onChange: (v: string) => void;
  trailing?: ReactNode;
}) {
  return (
    <label className="rh-field">
      <span className="rh-field-icon">{icon}</span>
      <span className="sr-only">{label}</span>
      <input
        className="rh-input"
        type={type}
        placeholder={label}
        autoComplete={autoComplete}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
      {trailing}
    </label>
  );
}

function PasswordField({
  label,
  value,
  disabled,
  onChange,
  autoComplete,
}: {
  label: string;
  value: string;
  disabled?: boolean;
  onChange: (v: string) => void;
  autoComplete: string;
}) {
  const [show, setShow] = useState(false);
  return (
    <Field
      icon={<LockIcon className="rh-icon-lock" />}
      label={label}
      type={show ? 'text' : 'password'}
      autoComplete={autoComplete}
      value={value}
      disabled={disabled}
      onChange={onChange}
      trailing={
        <button
          type="button"
          className="rh-eye"
          aria-label={show ? 'Hide password' : 'Show password'}
          aria-pressed={show}
          disabled={disabled}
          onClick={(e) => {
            e.preventDefault();
            setShow((s) => !s);
          }}
        >
          <EyeIcon visible={show} />
        </button>
      }
    />
  );
}

function PrimaryButton({
  icon,
  disabled,
  children,
}: {
  icon: ReactNode;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button type="submit" className="rh-primary" disabled={disabled}>
      <span className="rh-primary-inner">
        {icon}
        <span>{children}</span>
        <span className="rh-primary-stripes" aria-hidden="true" />
      </span>
    </button>
  );
}

export function LoginCard({
  tab,
  onTab,
}: {
  tab: AuthTab;
  onTab: (t: AuthTab) => void;
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [confirm, setConfirm] = useState('');
  const [remember, setRemember] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileResetSignal, setTurnstileResetSignal] = useState(0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [forgotSent, setForgotSent] = useState(false);
  const [message, setMessage] = useState<{
    kind: 'error' | 'info' | 'warn';
    text: string;
  } | null>(null);

  const isMountedRef = useRef(true);
  const submittingRef = useRef(false);

  const { status, role, sessionNotice, clearSessionNotice, login, register } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const routeState = (location.state as AuthRouteState | null) ?? null;
  const requestedFrom = routeState?.from ?? null;

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setMessage(null);
    setForgotSent(false);
    setPassword('');
    setConfirm('');
    setTurnstileToken('');
    setTurnstileResetSignal((prev) => prev + 1);
  }, [tab]);

  useEffect(() => {
    if ((tab === 'login' || tab === 'register') && status === 'authenticated') {
      const target = resolvePostLoginRedirect(role, requestedFrom);
      navigate(target, { replace: true });
    }
  }, [tab, status, role, requestedFrom, navigate]);

  const switchTab = (t: AuthTab) => {
    clearSessionNotice();
    setMessage(null);
    onTab(t);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (submittingRef.current) return;

    clearSessionNotice();
    setMessage(null);

    if (tab === 'forgot') {
      const check = validateForgotPasswordSubmission({
        email,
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
        const res = await apiRequest<AuthForgotPasswordData>('/auth/forgot-password', {
          method: 'POST',
          body: JSON.stringify(check.payload),
        });
        if (!isMountedRef.current) return;

        setForgotSent(true);
        setTurnstileToken('');
        setTurnstileResetSignal((prev) => prev + 1);
        setMessage({
          kind: 'info',
          text:
            res.data.notice ||
            'If an account matches this email, password recovery instructions have been dispatched.',
        });
      } catch (err) {
        if (!isMountedRef.current) return;
        const classified = classifyAuthError(err);
        setMessage({
          kind: classified.status === 503 ? 'warn' : 'error',
          text: classified.message,
        });
        setTurnstileToken('');
        setTurnstileResetSignal((prev) => prev + 1);
      } finally {
        submittingRef.current = false;
        if (isMountedRef.current) {
          setIsSubmitting(false);
        }
      }
      return;
    }

    if (tab === 'login') {
      const check = validateLoginSubmission({
        email,
        password,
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
        const authenticatedUser = await login(check.payload);
        if (!isMountedRef.current) return;

        const mappedRole = mapBackendUserRole(authenticatedUser);
        const destination = resolvePostLoginRedirect(mappedRole, requestedFrom);
        navigate(destination, { replace: true });
      } catch (err) {
        if (!isMountedRef.current) return;
        const classified = classifyAuthError(err);
        setMessage({ kind: 'error', text: classified.message });
        setTurnstileToken('');
        setTurnstileResetSignal((prev) => prev + 1);
      } finally {
        submittingRef.current = false;
        if (isMountedRef.current) {
          setIsSubmitting(false);
        }
      }
      return;
    }

    if (tab === 'register') {
      const check = validateRegisterSubmission({
        name,
        email,
        password,
        confirmPassword: confirm,
        termsAccepted,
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
        const result = await register(check.payload);
        if (!isMountedRef.current) return;

        setPassword('');
        setConfirm('');
        setTurnstileToken('');
        setTurnstileResetSignal((prev) => prev + 1);

        if (result.emailDeliveryAvailable) {
          setMessage({
            kind: 'info',
            text: result.notice || 'Account created. Verification email has been sent.',
          });
        } else {
          setMessage({
            kind: 'warn',
            text:
              result.notice ||
              'Account created. Email verification is pending, and verification email delivery is not configured yet.',
          });
        }
      } catch (err) {
        if (!isMountedRef.current) return;
        const classified = classifyAuthError(err);
        setMessage({ kind: 'error', text: classified.message });
        setTurnstileToken('');
        setTurnstileResetSignal((prev) => prev + 1);
      } finally {
        submittingRef.current = false;
        if (isMountedRef.current) {
          setIsSubmitting(false);
        }
      }
    }
  };

  const tabs: { key: AuthTab; label: string; icon: ReactNode }[] = [
    { key: 'login', label: 'Login', icon: <UserIcon className="rh-icon-fill" /> },
    { key: 'register', label: 'Register', icon: <PencilLineIcon /> },
    { key: 'forgot', label: 'Forgot Password', icon: <RefreshCcwIcon /> },
  ];

  const heading =
    tab === 'login' ? (
      <>
        Welcome <em>Back!</em>
      </>
    ) : tab === 'register' ? (
      <>
        Create <em>Account</em>
      </>
    ) : (
      <>
        Reset <em>Password</em>
      </>
    );
  const sub =
    tab === 'login'
      ? 'Login to continue your journey'
      : tab === 'register'
        ? 'Join ReviewHub and start reviewing'
        : 'Enter your email to receive a 30-minute recovery link';

  const buttonLabel = isSubmitting
    ? tab === 'login'
      ? 'Logging in...'
      : tab === 'register'
        ? 'Creating...'
        : 'Sending Link...'
    : tab === 'login'
      ? 'Login'
      : tab === 'register'
        ? 'Register'
        : 'Send Recovery Link';

  return (
    <section className="rh-card-wrap" aria-label="Account">
      <div className="rh-card">
        <div className="rh-card-inner">
          <div className="rh-tabs" role="tablist" aria-label="Account options">
            {tabs.map((t) => (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={tab === t.key}
                className={`rh-tab rh-tab-${t.key}`}
                onClick={() => switchTab(t.key)}
              >
                {t.icon}
                <span>{t.label}</span>
              </button>
            ))}
          </div>

          <h1 className="rh-heading">{heading}</h1>
          <p className="rh-sub">
            <span>{sub}</span>
          </p>

          <form className="rh-form" onSubmit={submit} noValidate>
            {sessionNotice && (
              <p role="status" className="rh-msg rh-msg-warn">
                {sessionNotice}
              </p>
            )}

            {tab === 'register' && (
              <Field
                icon={<UserIcon className="rh-icon-fill" />}
                label="Full Name"
                type="text"
                autoComplete="name"
                value={name}
                disabled={isSubmitting}
                onChange={setName}
              />
            )}
            <Field
              icon={<MailSolidIcon className="rh-icon-mail" />}
              label="Email Address"
              type="email"
              autoComplete="email"
              value={email}
              disabled={isSubmitting}
              onChange={setEmail}
            />
            {tab !== 'forgot' && (
              <PasswordField
                label="Password"
                value={password}
                disabled={isSubmitting}
                onChange={setPassword}
                autoComplete={tab === 'login' ? 'current-password' : 'new-password'}
              />
            )}
            {tab === 'register' && (
              <PasswordField
                label="Confirm Password"
                value={confirm}
                disabled={isSubmitting}
                onChange={setConfirm}
                autoComplete="new-password"
              />
            )}

            {tab === 'login' && (
              <div className="rh-row">
                <label className="rh-check">
                  <input
                    type="checkbox"
                    checked={remember}
                    disabled={isSubmitting}
                    onChange={(e) => setRemember(e.target.checked)}
                  />
                  <span className="rh-check-box" aria-hidden="true" />
                  <span>Remember Me</span>
                </label>
                <button
                  type="button"
                  className="rh-link"
                  onClick={() => switchTab('forgot')}
                >
                  Forgot Password? <ChevronRightIcon />
                </button>
              </div>
            )}

            {tab === 'register' && (
              <label className="rh-check rh-check-terms">
                <input
                  type="checkbox"
                  checked={termsAccepted}
                  disabled={isSubmitting}
                  onChange={(e) => setTermsAccepted(e.target.checked)}
                />
                <span className="rh-check-box" aria-hidden="true" />
                <span>
                  I agree to the{' '}
                  <Link className="rh-inline-link" to="/terms">
                    Terms
                  </Link>{' '}
                  and{' '}
                  <Link className="rh-inline-link" to="/privacy">
                    Privacy Policy
                  </Link>
                  .
                </span>
              </label>
            )}

            <div className="rh-turnstile">
              <TurnstileWidget
                siteKey={TURNSTILE_SITE_KEY}
                resetSignal={turnstileResetSignal}
                onTokenChange={setTurnstileToken}
              />
            </div>

            <PrimaryButton icon={<LogInIcon />} disabled={isSubmitting}>
              {buttonLabel}
            </PrimaryButton>

            {message && (
              <p role="status" className={`rh-msg rh-msg-${message.kind}`}>
                {message.text}
              </p>
            )}

            {tab === 'forgot' && (
              <div className="rh-row" style={{ justifyContent: 'center' }}>
                <Link to="/reset-password" className="rh-inline-link">
                  {forgotSent
                    ? 'Open Reset Password Page (Enter Token Manually)'
                    : 'Already have a Recovery Token? Reset Password'}
                </Link>
              </div>
            )}
          </form>

          {tab !== 'forgot' && (
            <>
              <div className="rh-or">
                <span>OR</span>
              </div>

              <div className="rh-social">
                <button
                  type="button"
                  className="rh-social-btn"
                  onClick={() =>
                    setMessage({
                      kind: 'info',
                      text: 'Google login is not connected yet. Please use email and password.',
                    })
                  }
                >
                  <GoogleIcon className="rh-social-icon" />
                  <span>Continue with Google</span>
                </button>
                <button
                  type="button"
                  className="rh-social-btn"
                  onClick={() =>
                    setMessage({
                      kind: 'info',
                      text: 'GitHub login is not connected yet. Please use email and password.',
                    })
                  }
                >
                  <GitHubIcon className="rh-social-icon rh-gh" />
                  <span>Continue with GitHub</span>
                </button>
              </div>
            </>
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
        <Link to="/" className="rh-bottom-link">
          ← Back to Homepage
        </Link>
        <span className="rh-bottom-legal">
          <Link to="/privacy">Privacy</Link> · <Link to="/terms">Terms</Link>
        </span>
      </div>
    </section>
  );
}
