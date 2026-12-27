import type { SupabaseClient } from "@supabase/supabase-js";

export const MIN_PASSWORD_LENGTH = 8;

export type PasswordChange = { error: string } | { error?: undefined; othersSignedOut: boolean };
export type ChangePassword = (current: string, next: string) => Promise<PasswordChange>;

const CONNECTION_ERROR = "Could not reach the sign-in service. Check your connection and try again.";

// Officer logins use made-up addresses that cannot receive email, so this never relies on one. Signing in again proves
// the current password and gives Supabase the recent sign-in it can require before a password change.
export async function changePassword(
  auth: Pick<SupabaseClient["auth"], "signInWithPassword" | "updateUser" | "signOut">,
  email: string,
  current: string,
  next: string,
): Promise<PasswordChange> {
  const signIn = await auth.signInWithPassword({ email, password: current });
  if (signIn.error) {
    if (signIn.error.code === "invalid_credentials") return { error: "The current password is wrong." };
    if (signIn.error.status === 429) return { error: "Too many attempts. Wait a few minutes and try again." };
    return { error: CONNECTION_ERROR };
  }
  const { error } = await auth.updateUser({ password: next, current_password: current });
  if (error) {
    if (error.code === "same_password") return { error: "Choose a password different from the current one." };
    if (error.code === "weak_password") return { error: "That password is too easy to guess. Choose a longer one." };
    console.error("Could not change the password.", error);
    return { error: "Could not confirm the change. Try signing in with the new password on another device before trying again." };
  }
  // The password has changed by now, so a failure here is a warning and not an error.
  try {
    const others = await auth.signOut({ scope: "others" });
    if (others.error) console.error("Could not sign out other devices.", others.error);
    return { othersSignedOut: !others.error };
  } catch (failure) {
    console.error("Could not sign out other devices.", failure);
    return { othersSignedOut: false };
  }
}

export function renderPasswordModal(): string {
  return `<dialog class="edit-modal" id="password-modal" aria-labelledby="password-title">
          <div class="edit-modal__header"><h2 id="password-title">Change password</h2><button class="edit-modal__close" type="button" aria-label="Close password dialog">×</button></div>
          <form class="account-form" id="password-form">
            <div class="account-form__field"><label for="password-current">Current password</label><input id="password-current" type="password" autocomplete="current-password" required /></div>
            <div class="account-form__field"><label for="password-new">New password</label><input id="password-new" type="password" autocomplete="new-password" minlength="${MIN_PASSWORD_LENGTH}" required /></div>
            <div class="account-form__field"><label for="password-repeat">New password again</label><input id="password-repeat" type="password" autocomplete="new-password" required /></div>
            <p class="account-form__hint">At least ${MIN_PASSWORD_LENGTH} characters. Everyone else using this login will be signed out. Keep the new password safe: it cannot be reset by email.</p>
            <p class="account-form__error" role="alert" hidden></p>
            <button class="button button--primary" type="submit">Change password</button>
          </form>
        </dialog>`;
}

export function setupPasswordModal(root: HTMLElement, change: ChangePassword, notify: (message: string) => void): void {
  const modal = root.querySelector<HTMLDialogElement>("#password-modal")!;
  const form = modal.querySelector<HTMLFormElement>("#password-form")!;
  const [current, next, repeat] = [...form.querySelectorAll<HTMLInputElement>("input")];
  const error = form.querySelector<HTMLElement>(".account-form__error")!;
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  const close = modal.querySelector<HTMLButtonElement>(".edit-modal__close")!;
  let busy = false;
  const fail = (message: string): void => {
    error.textContent = message;
    error.hidden = false;
  };
  root.querySelector("#password-open")!.addEventListener("click", () => {
    form.reset();
    error.hidden = true;
    modal.showModal();
  });
  close.addEventListener("click", () => modal.close());
  modal.addEventListener("click", (event) => {
    if (event.target === modal && !busy) modal.close();
  });
  modal.addEventListener("cancel", (event) => {
    if (busy) event.preventDefault();
  });
  modal.addEventListener("close", () => form.reset());
  form.addEventListener("input", () => { error.hidden = true; });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (busy) return;
    if (next.value !== repeat.value) {
      fail("The new passwords do not match.");
      return;
    }
    busy = true;
    form.inert = true;
    close.disabled = true;
    submit.textContent = "Changing…";
    let result: PasswordChange;
    try {
      result = await change(current.value, next.value);
    } catch (failure) {
      console.error("Could not change the password.", failure);
      result = { error: CONNECTION_ERROR };
    }
    busy = false;
    form.inert = false;
    close.disabled = false;
    submit.textContent = "Change password";
    if (result.error !== undefined) {
      fail(result.error);
      return;
    }
    modal.close();
    notify(result.othersSignedOut ? "Password changed. Other devices were signed out."
      : "Password changed, but other devices may still be signed in.");
  });
}
