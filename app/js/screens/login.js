import { supabase, waitForSession } from "../supabase.js";
import { setStatus } from "../util.js";

export function renderLogin(root, { onSignedIn }) {
  root.innerHTML = `
    <section class="screen screen-login">
      <div class="login-hero">
        <div class="login-mark" aria-hidden="true">⚽</div>
        <h1>GPSL</h1>
        <p>Owner app — simplified for phone</p>
      </div>
      <form class="login-form" id="loginForm">
        <label>Email
          <input id="loginEmail" type="email" autocomplete="username" required />
        </label>
        <label>Password
          <input id="loginPassword" type="password" autocomplete="current-password" required />
        </label>
        <button type="submit" class="btn btn-primary" id="loginBtn">Sign in</button>
        <p class="status" id="loginStatus" hidden></p>
      </form>
      <p class="login-foot">Same account as the website. Website &amp; portrait layouts stay separate.</p>
    </section>
  `;

  const form = root.querySelector("#loginForm");
  const status = root.querySelector("#loginStatus");
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = root.querySelector("#loginEmail").value.trim();
    const password = root.querySelector("#loginPassword").value;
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
    onSignedIn?.(session.user);
  });
}
