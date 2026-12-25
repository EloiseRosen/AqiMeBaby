import React, { useState } from 'react';
import { api } from './api';
import Header from './Header';

export default function ConfirmEmail({ token }) {
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState(token === 'expired'
    ? 'This link has expired. Sign in and request a new confirmation email.' : '');

  async function confirm() {
    setPending(true);
    try {
      const response = await api('confirmEmail', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      });
      const result = await response.json();
      setMessage(result.message || result.error);
    } catch {
      setMessage('Unable to confirm email. Reopen your email link to retry.');
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="main">
      <Header isLoggedIn={false} />
      <div className="login-container">
        <h2>Verify email</h2>
        {message ? <p role="status">{message}</p> : <>
          <p>Confirm only if you created an AQI Me Baby account and want alert emails.</p>
          <button className="blue-button" disabled={pending} onClick={confirm}>Confirm email</button>
        </>}
        <p><a href="/">Return to AQI Me Baby</a></p>
      </div>
    </div>
  );
}
