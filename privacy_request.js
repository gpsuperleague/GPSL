import { supabase, getAuthUser } from "./supabase_client.js";

function setStatus(el, message, isError = false) {
  if (!el) return;
  el.textContent = message || "";
  el.classList.toggle("is-error", isError);
  el.classList.toggle("is-ok", !!message && !isError);
}

function reasonText(reason, need) {
  if (reason === "email") return "Enter the email address on the GPSL account.";
  if (reason === "message_required") return "Write the privacy question or request.";
  if (reason === "confirm") return `Type "${need || "delete my account"}" to confirm.`;
  if (reason === "rate") return "That email already sent three requests today. Try again tomorrow.";
  if (reason === "tag") return "That owner tag is too long.";
  if (reason === "message") return "That message is too long.";
  return "Could not send the request.";
}

export async function wirePrivacyRequestForm({ kind }) {
  const form = document.getElementById("privacyRequestForm");
  const status = document.getElementById("privacyRequestStatus");
  const emailInput = document.getElementById("requestEmail");
  if (!form) return;

  try {
    const user = await getAuthUser();
    if (user?.email && emailInput && !emailInput.value) {
      emailInput.value = user.email;
    }
  } catch {
    /* public page still works signed out */
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const email = document.getElementById("requestEmail")?.value.trim() || "";
    const ownerTag = document.getElementById("requestTag")?.value.trim() || "";
    const message = document.getElementById("requestMessage")?.value.trim() || "";
    const confirm = document.getElementById("requestConfirm")?.value.trim() || "";
    const button = form.querySelector("button[type='submit']");
    if (button) button.disabled = true;
    setStatus(status, "Sending…");

    const { data, error } = await supabase.rpc("gpsl_privacy_request_submit", {
      p_kind: kind,
      p_email: email,
      p_owner_tag: ownerTag || null,
      p_message: message || null,
      p_confirm: confirm || null,
    });

    if (button) button.disabled = false;

    if (error) {
      setStatus(
        status,
        (error.message || "Could not send the request.") +
          " If this page was just published, the privacy request patch may still need applying.",
        true
      );
      return;
    }

    if (!data?.ok) {
      setStatus(status, reasonText(data?.reason, data?.need), true);
      return;
    }

    form.reset();
    setStatus(
      status,
      kind === "deletion"
        ? "Deletion request sent. League admin will review it. You do not need Discord, and you do not need to reinstall the app."
        : "Privacy enquiry sent. League admin will reply using the email address you entered."
    );
  });
}
