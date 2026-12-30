import { useApp } from '../lib/store';
import { NewRecoveryCode } from './RecoveryCode';

/** The last step of making an account: the code that opens it again if the password is forgotten. */
export function SignupRecovery() {
  const { signupCode, dismissSignupCode } = useApp();
  if (signupCode === null) return (
    <div className="login2-modal signup-recovery" role="alertdialog" aria-modal="true" aria-label="Recovery code unavailable">
      <div className="login2-modal-card">
        <h3>Recovery code unavailable</h3>
        <p>Your account is ready. Go to My Page → Account security to create a recovery code while you still know your password.</p>
        <button type="button" className="login2-cta" onClick={dismissSignupCode}>Continue</button>
      </div>
    </div>
  );
  if (!signupCode) return null;
  return <div className="login2-modal signup-recovery" role="dialog" aria-modal="true" aria-label="Save your recovery code">
    <div className="login2-modal-card">
      <h3>Save your recovery code</h3>
      <p>Your account is ready. If you ever forget your password, this code is how you get back in without waiting for support.</p>
      <NewRecoveryCode code={signupCode} onSaved={dismissSignupCode} saved="I have saved it, continue" />
      <p className="recovery-support">You can replace it at any time in My Page, under Account security.</p>
    </div>
  </div>;
}
