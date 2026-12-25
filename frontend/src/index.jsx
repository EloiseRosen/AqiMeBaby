import React from 'react';
import ReactDOM from 'react-dom/client';
import '@fortawesome/fontawesome-free/css/fontawesome.min.css';
import '@fortawesome/fontawesome-free/css/solid.min.css';
import './index.css';
import App from './App';


// Keep the reset token in memory only. Recognize older links too so the
// form can explain they expired.
const page = new URL(window.location.href);
const resetToken = new URLSearchParams(page.hash.slice(1)).get('pwResetToken')
  || page.searchParams.get('pwResetToken');
if (resetToken) {
  page.hash = '';
  page.searchParams.delete('pwResetToken');
  window.history.replaceState(null, '', page);
}

const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(
  <App resetToken={resetToken} />
);
