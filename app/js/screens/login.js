import { supabase, waitForSession } from "../supabase.js";
import { setStatus } from "../util.js";

const LOGIN_STORE = "gpslAppLogin";

function readSavedLogin() {
  try {
    const raw = localStorage.getItem(LOGIN_STORE);
    if (!raw) return { email: "", password: "" };
    const parsed = JSON.parse(raw);
    return {
      email: String(parsed?.email || ""),
      password: String(parsed?.password || ""),
    };
  } catch {
    return { email: "", password: "" };
  }
}

function saveLogin(email, password) {
  try {
    localStorage.setItem(LOGIN_STORE, JSON.stringify({ email, password }));
  } catch {
    /* ignore quota / private mode */
  }
}

export function renderLogin(root, { onSignedIn }) {
  const saved = readSavedLogin();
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
      <p class="login-foot"><a href="../privacy.html">Privacy policy</a></p>
    </section>
  `;

  const form = root.querySelector("#loginForm");
  const status = root.querySelector("#loginStatus");
  const emailInput = root.querySelector("#loginEmail");
  const passwordInput = root.querySelector("#loginPassword");
  if (emailInput) emailInput.value = saved.email;
  if (passwordInput) passwordInput.value = saved.password;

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
    saveLogin(email, password);
    onSignedIn?.(session.user);
  });
}
