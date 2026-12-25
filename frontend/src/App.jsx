import React, { useState, useEffect } from 'react';
import Logout from './Logout';
import Header from './Header';
import Login from './Login';
import Account from './Account';
import Alerts from './Alerts';
import ResetPw from './ResetPw';
import Footer from './Footer';

import { api } from './api';


/**
 * The App component is the main component, which controls whether user sees
 * login/create account, password reset, or account and alerts view. Also has
 * state for logged in, password reset, and display messages.
 */
function App({ resetToken }) {
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [pwResetToken, setPwResetToken] = useState(resetToken);
  const [pwResetSuccessMsg, setPwResetSuccessMsg] = useState('');
  const [accountPwResetMsg, setAccountPwResetMsg] = useState('');

  const [logoutError, setLogoutError] = useState('');

  function handleUnauthorized() {
    setIsLoggedIn(false);
    setPwResetSuccessMsg('');
    setLogoutError('');
  }

  async function logout() {
    try {
      const response = await api('logout', { method: 'POST' });
      if (!response.ok) throw new Error();
      handleUnauthorized();
    } catch {
      setLogoutError('Unable to log out. Please try again.');
    }
  }

  useEffect(() => {
    if (resetToken) return;
    let active = true;
    api('jwt').then(response => {
      if (active && response.ok) setIsLoggedIn(true);
    }).catch(() => {});
    return () => { active = false; };
  }, [resetToken]);

  /**
   * When password reset is successful, remove password reset token, set password reset success message, and
   * have user log back in.
   */
  function handlePwResetSuccess() {
    setPwResetToken(null);
    handleUnauthorized(); // have them log back in
    setPwResetSuccessMsg('Password Reset Successfully!');
  };

  return (
    <>
      <div className="main">
        {isLoggedIn && <Logout onLogout={logout} />}
        {logoutError && <p role="alert">{logoutError}</p>}
        <Header isLoggedIn={isLoggedIn} />
        {pwResetToken !== null ? (
          <ResetPw onPwResetSuccess={handlePwResetSuccess} pwResetToken={pwResetToken}/>
          ) : (
          <>
            {!isLoggedIn && 
              <Login
                setIsLoggedIn={setIsLoggedIn} 
                pwResetSuccessMsg={pwResetSuccessMsg} 
                setPwResetSuccessMsg={setPwResetSuccessMsg}
                setAccountPwResetMsg={setAccountPwResetMsg}
              />
            }
            {isLoggedIn && 
              <Account 
                onUnauthorized={handleUnauthorized} 
                accountPwResetMsg={accountPwResetMsg} 
                setAccountPwResetMsg={setAccountPwResetMsg} 
              />
            }
            {isLoggedIn && <Alerts onUnauthorized={handleUnauthorized} />}
          </>
        )}
      </div>
      <Footer />
    </>
  );
}

export default App;
