import { supabase, waitForSession } from "../supabase.js";
import { setStatus } from "../util.js";

const LOGIN_STORE = "gpslAppLogin";

export function scrubSavedPassword() {
  try {
    const raw = localStorage.getItem(LOGIN_STORE);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    const email = String(parsed?.email || "");
    if (parsed && Object.prototype.hasOwnProperty.call(parsed, "password")) {
      if (email) localStorage.setItem(LOGIN_STORE, JSON.stringify({ email }));
      else localStorage.removeItem(LOGIN_STORE);
    }
  } catch {
    try {
      localStorage.removeItem(LOGIN_STORE);
    } catch {
      /* ignore quota / private mode */
    }
  }
}

function readSavedEmail() {
  scrubSavedPassword();
  try {
    const raw = localStorage.getItem(LOGIN_STORE);
    if (!raw) return "";
    const parsed = JSON.parse(raw);
    return String(parsed?.email || "");
  } catch {
    return "";
  }
}

function saveEmail(email) {
  try {
    if (!email) {
      localStorage.removeItem(LOGIN_STORE);
      return;
    }
    localStorage.setItem(LOGIN_STORE, JSON.stringify({ email }));
  } catch {
    /* ignore quota / private mode */
  }
}

export function renderLogin(root, { onSignedIn }) {
  const savedEmail = readSavedEmail();
  root.innerHTML = `
    <section class="screen screen-login">
      <div class="login-hero">
        <div class="login-mark" aria-hidden="true">⚽</div>
        <h1>GPSL</h1>
        <p>Owner app — simplified for phone</p>
      </div>
      <form class="login-form" id="loginForm">
        <label>Email
          <input id="loginEmail" name="email" type="email" autocomplete="username" required />
        </label>
        <label>Password
          <input id="loginPassword" name="password" type="password" autocomplete="current-password" required />
        </label>
        <button type="submit" class="btn btn-primary" id="loginBtn">Sign in</button>
        <p class="status" id="loginStatus" hidden></p>
      </form>
      <p class="login-foot">Same account as the website. Website &amp; portrait layouts stay separate.</p>
      <p class="login-foot"><a href="privacy.html">Privacy policy</a> · <a href="account_deletion.html">Delete account</a></p>
    </section>
  `;

  const form = root.querySelector("#loginForm");
  const status = root.querySelector("#loginStatus");
  const emailInput = root.querySelector("#loginEmail");
  const passwordInput = root.querySelector("#loginPassword");
  if (emailInput) emailInput.value = savedEmail;
  if (passwordInput) passwordInput.value = "";

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = emailInput.value.trim();
    const password = passwordInput.value;
    const btn = root.querySelector("#loginBtn");
    btn.disabled = true;
    setStatus(status, "Signing in…");
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      setStatus(status, error.message || "Sign-in failed", true);
      btn.disabled = false;
      return;
    }
    const session = await waitForSession();
    if (!session) {
      setStatus(status, "Signed in, but session did not settle. Try again.", true);
      btn.disabled = false;
      return;
    }
    saveEmail(email);
    onSignedIn?.(session.user);
  });
}
