import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Footer } from '../components/Footer';
import { Navbar } from '../components/Navbar';
import { EnvBackdrop } from '../components/scifi/EnvBackdrop';
import {
  classifyBootstrapError,
  createBootstrapSubmitter,
  validateAdminBootstrapInput,
  type BootstrapErrorInfo,
} from '../lib/adminBootstrap';
import type { AdminBootstrapData } from '../types/api';

export default function AdminBootstrapPage() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [bootstrapSecret, setBootstrapSecret] = useState('');

  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [showSecret, setShowSecret] = useState(false);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isCompleted, setIsCompleted] = useState(false);
  const [errorBanner, setErrorBanner] = useState<BootstrapErrorInfo | null>(null);
  const [successResult, setSuccessResult] = useState<{
    data: AdminBootstrapData;
    requestId: string;
  } | null>(null);

  const isMountedRef = useRef(true);
  const submittingRef = useRef(false);
  const submitterRef = useRef(createBootstrapSubmitter());

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      setPassword('');
      setConfirmPassword('');
      setBootstrapSecret('');
    };
  }, []);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submittingRef.current || isCompleted) return;

    setErrorBanner(null);

    const validation = validateAdminBootstrapInput({
      name,
      email,
      password,
      confirmPassword,
      bootstrapSecret,
    });

    if (!validation.ok) {
      setErrorBanner({
        status: 400,
        code: 'VALIDATION_ERROR',
        kind: 'validation',
        message: validation.message,
        alreadyBootstrapped: false,
      });
      return;
    }

    submittingRef.current = true;
    setIsSubmitting(true);

    try {
      const response = await submitterRef.current.submit(validation.payload);
      if (!isMountedRef.current) return;

      // Clear sensitive inputs immediately after successful bootstrap
      setPassword('');
      setConfirmPassword('');
      setBootstrapSecret('');
      setIsCompleted(true);
      setSuccessResult(response);
    } catch (err) {
      if (!isMountedRef.current) return;
      const classified = classifyBootstrapError(err);
      setErrorBanner(classified);
      if (classified.alreadyBootstrapped) {
        setPassword('');
        setConfirmPassword('');
        setBootstrapSecret('');
        setIsCompleted(true);
      }
    } finally {
      submittingRef.current = false;
      if (isMountedRef.current) {
        setIsSubmitting(false);
      }
    }
  };

  return (
    <>
      <EnvBackdrop variant="admin" />
      <Navbar />

      <main className="env-shell">
        <div className="container foundation-page sci-reveal" style={{ maxWidth: '640px' }}>
          <section
            className="sci-panel hud-brackets foundation-card"
            aria-labelledby="bootstrap-heading"
          >
            <div className="foundation-card__header">
              <span className="hud-chip hud-chip--cyan">ONE-TIME SYSTEM SETUP</span>
              <span className="hud-chip hud-chip--warn">SAME-ORIGIN // TEMPORARY</span>
            </div>

            <h1 id="bootstrap-heading" className="foundation-title">
              First Super Admin Bootstrap
            </h1>
            <p className="foundation-subtitle">
              Create the initial Super Admin account for ReviewHub using the server-configured{' '}
              <code>ADMIN_BOOTSTRAP_SECRET</code>. This one-time operation is enforced by the
              backend database lock.
            </p>

            {errorBanner && (
              <div className="nav-logout-alert--inline" role="alert">
                <div>
                  <strong>
                    {errorBanner.kind === 'network'
                      ? 'Connection Error:'
                      : `Bootstrap Error (${errorBanner.code}):`}
                  </strong>{' '}
                  {errorBanner.message}
                </div>
              </div>
            )}

            {successResult && (
              <div className="foundation-box" role="status" aria-live="polite">
                <div className="foundation-card__header">
                  <span className="foundation-box__label">Super Admin Bootstrap Completed</span>
                  <span className="hud-chip">ROLE: {successResult.data.assignedRole}</span>
                </div>
                <p className="section-desc">
                  Initial Super Admin account created successfully (Admin ID:{' '}
                  <code>{successResult.data.adminId}</code> • Request ID:{' '}
                  <code>{successResult.requestId}</code>).
                </p>
                <div className="nav-logout-alert--inline" role="note">
                  <strong>Mandatory Next Security Step:</strong> {successResult.data.nextAction} Go
                  to Cloudflare Pages Dashboard → Settings → Variables and Secrets and delete{' '}
                  <code>ADMIN_BOOTSTRAP_SECRET</code>, then redeploy.
                </div>
                <div className="foundation-actions">
                  <Link to="/login" className="btn btn-primary">
                    Proceed to Login
                  </Link>
                  <Link to="/" className="btn btn-secondary">
                    Return to Homepage
                  </Link>
                </div>
              </div>
            )}

            {!successResult && (
              <form className="pub-form" style={{ padding: 0 }} onSubmit={handleSubmit}>
                <div className="pub-field">
                  <label className="pub-label" htmlFor="bootstrap-name">
                    Admin Name
                  </label>
                  <input
                    id="bootstrap-name"
                    name="name"
                    type="text"
                    className="sci-input"
                    placeholder="Enter Super Admin full name"
                    autoComplete="name"
                    minLength={2}
                    maxLength={80}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    disabled={isSubmitting || isCompleted}
                    required
                  />
                </div>

                <div className="pub-field">
                  <label className="pub-label" htmlFor="bootstrap-email">
                    Admin Email
                  </label>
                  <input
                    id="bootstrap-email"
                    name="email"
                    type="email"
                    className="sci-input"
                    placeholder="admin@example.com"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    disabled={isSubmitting || isCompleted}
                    required
                  />
                </div>

                <div className="pub-field">
                  <label className="pub-label" htmlFor="bootstrap-password">
                    Admin Password (min 8 characters)
                  </label>
                  <div style={{ display: 'flex', gap: '0.5rem' }}>
                    <input
                      id="bootstrap-password"
                      name="password"
                      type={showPassword ? 'text' : 'password'}
                      className="sci-input"
                      placeholder="Strong password (8-128 chars)"
                      autoComplete="new-password"
                      minLength={8}
                      maxLength={128}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      disabled={isSubmitting || isCompleted}
                      required
                    />
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => setShowPassword((prev) => !prev)}
                      disabled={isSubmitting || isCompleted}
                    >
                      {showPassword ? 'Hide' : 'Show'}
                    </button>
                  </div>
                </div>

                <div className="pub-field">
                  <label className="pub-label" htmlFor="bootstrap-confirm-password">
                    Confirm Password
                  </label>
                  <div style={{ display: 'flex', gap: '0.5rem' }}>
                    <input
                      id="bootstrap-confirm-password"
                      name="confirmPassword"
                      type={showConfirmPassword ? 'text' : 'password'}
                      className="sci-input"
                      placeholder="Re-enter password"
                      autoComplete="new-password"
                      minLength={8}
                      maxLength={128}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      disabled={isSubmitting || isCompleted}
                      required
                    />
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => setShowConfirmPassword((prev) => !prev)}
                      disabled={isSubmitting || isCompleted}
                    >
                      {showConfirmPassword ? 'Hide' : 'Show'}
                    </button>
                  </div>
                </div>

                <div className="pub-field">
                  <label className="pub-label" htmlFor="bootstrap-secret">
                    Bootstrap Secret (sent via X-Bootstrap-Secret header)
                  </label>
                  <div style={{ display: 'flex', gap: '0.5rem' }}>
                    <input
                      id="bootstrap-secret"
                      name="bootstrapSecret"
                      type={showSecret ? 'text' : 'password'}
                      className="sci-input"
                      placeholder="ADMIN_BOOTSTRAP_SECRET (min 24 chars)"
                      autoComplete="off"
                      spellCheck={false}
                      minLength={24}
                      value={bootstrapSecret}
                      onChange={(e) => setBootstrapSecret(e.target.value)}
                      disabled={isSubmitting || isCompleted}
                      required
                    />
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => setShowSecret((prev) => !prev)}
                      disabled={isSubmitting || isCompleted}
                    >
                      {showSecret ? 'Hide' : 'Show'}
                    </button>
                  </div>
                </div>

                <div className="foundation-actions">
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={isSubmitting || isCompleted}
                  >
                    {isSubmitting
                      ? 'Bootstrapping Super Admin...'
                      : isCompleted
                        ? 'Bootstrap Completed'
                        : 'Create First Super Admin'}
                  </button>
                  <Link to="/login" className="btn btn-secondary">
                    Go to Login
                  </Link>
                </div>
              </form>
            )}
          </section>
        </div>
      </main>

      <Footer />
    </>
  );
}
