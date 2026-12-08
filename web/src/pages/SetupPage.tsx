import { useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { useBootstrap, useSetupStatus } from "../api/queries";
import { errorMessage } from "../api/client";
import { Splash } from "../components/AuthGate";

export function SetupPage() {
  const setup = useSetupStatus();
  const bootstrap = useBootstrap();
  const navigate = useNavigate();
  const [setupToken, setSetupToken] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);

  if (setup.isLoading) return <Splash label="Checking setup state…" />;
  if (setup.data && !setup.data.setup_required) {
    return <Navigate to="/login" replace />;
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    if (password !== confirm) {
      setError("Passwords do not match.");
      return;
    }
    try {
      await bootstrap.mutateAsync({ setup_token: setupToken, email, name, password });
      navigate("/", { replace: true });
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }

  return (
    <div className="auth-page">
      <form className="auth-card" onSubmit={handleSubmit}>
        <p className="eyebrow">First-run setup</p>
        <h1>Create the first admin</h1>
        <p className="muted">
          Enter the setup token from your Worker secrets, then create the administrator account.
        </p>
        <label className="field">
          <span>Setup token</span>
          <input
            type="password"
            value={setupToken}
            onChange={(event) => setSetupToken(event.target.value)}
            autoComplete="off"
            required
          />
        </label>
        <label className="field">
          <span>Name</span>
          <input value={name} onChange={(event) => setName(event.target.value)} required />
        </label>
        <label className="field">
          <span>Email</span>
          <input
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            autoComplete="username"
            required
          />
        </label>
        <label className="field">
          <span>Password</span>
          <input
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="new-password"
            minLength={10}
            required
          />
        </label>
        <label className="field">
          <span>Confirm password</span>
          <input
            type="password"
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
            autoComplete="new-password"
            minLength={10}
            required
          />
        </label>
        {error && <p className="form-error">{error}</p>}
        <button type="submit" className="button button--primary button--block" disabled={bootstrap.isPending}>
          {bootstrap.isPending ? "Creating admin…" : "Create admin"}
        </button>
        <p className="muted auth-card__footer">
          Already set up? <Link to="/login">Sign in</Link>
        </p>
      </form>
    </div>
  );
}
