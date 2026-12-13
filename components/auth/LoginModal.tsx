"use client";

import { useState, useRef, useEffect, type FormEvent } from "react";
import { useAuth } from "@/lib/auth/AuthContext";
import { ApiError } from "@/lib/auth/api";
import { NativeDialog } from "@/components/ui/NativeDialog";
import { NotatorMark } from "@/components/ui/NotatorMark";

interface LoginModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
}

const fieldClass =
  "w-full rounded-md border border-notator-border-bright bg-notator-bg px-3 py-2.5 text-base text-notator-text placeholder:text-notator-text-dim focus:border-notator-accent focus:outline-2 focus:outline-offset-2 focus:outline-notator-accent";
const actionClass =
  "min-h-10 cursor-pointer rounded px-1 text-xs font-semibold text-notator-accent hover:underline disabled:cursor-default disabled:text-notator-text-dim disabled:no-underline";

function LoginModalForm({
  onClose,
  onSuccess,
}: Omit<LoginModalProps, "isOpen">) {
  const { requestOtp, verifyOtp } = useAuth();
  const [step, setStep] = useState<"email" | "otp">("email");
  const [email, setEmail] = useState("");
  const [otp, setOtp] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<"send" | "verify" | null>(null);
  const [resent, setResent] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const resendAt = useRef(0);
  const countingDown = seconds > 0;
  const input = useRef<HTMLInputElement>(null);
  const checking = step === "otp";
  const address = email.trim().toLowerCase();
  const remaining =
    seconds > 60 ? `${Math.ceil(seconds / 60)} min` : `${seconds}s`;

  useEffect(() => {
    input.current?.focus();
  }, [step]);

  // A user may leave the tab to check mail. Recompute from the deadline so
  // suspended timers do not make them wait a second time on return.
  useEffect(() => {
    if (!countingDown) return;
    const timer = window.setInterval(() => {
      setSeconds(
        Math.max(0, Math.ceil((resendAt.current - Date.now()) / 1000)),
      );
    }, 1000);
    return () => window.clearInterval(timer);
  }, [countingDown]);

  async function sendCode() {
    if (pending || !address) return;
    setPending("send");
    setError(null);
    setResent(false);
    let cooldown = 60;
    try {
      await requestOtp(address);
      setResent(checking);
      setOtp("");
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to send a code. Try again.",
      );
      // A user who closed this dialog can still use an outstanding code.
      if (!(err instanceof ApiError && err.status === 429)) return;
      cooldown = err.retryAfter ?? cooldown;
    } finally {
      setPending(null);
    }
    resendAt.current = Date.now() + cooldown * 1000;
    setSeconds(cooldown);
    setStep("otp");
    if (checking) input.current?.focus();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!checking) return sendCode();
    if (pending || otp.length !== 6) return;
    setPending("verify");
    setError(null);
    setResent(false);
    try {
      await verifyOtp(address, otp);
      onClose();
      onSuccess?.();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to verify the code. Try again.",
      );
      input.current?.select();
    } finally {
      setPending(null);
    }
  }

  return (
    <NativeDialog
      open
      onClose={onClose}
      title="Notator Online"
      widthClass="w-[420px]"
      bodyClassName="p-5 sm:p-6"
      id="login-modal"
      closeButtonId="login-close-btn"
    >
      <form
        onSubmit={submit}
        onKeyDown={(e) => e.stopPropagation()}
        aria-busy={!!pending}
        className="font-sans"
      >
        <div className="mb-3 flex items-center gap-3">
          <NotatorMark size={34} />
          <h2 className="text-xl font-semibold tracking-tight text-notator-text">
            {checking ? "Check your email" : "Sign in with email"}
          </h2>
        </div>
        <p
          id="login-instructions"
          className="mb-5 text-sm leading-relaxed text-notator-text-muted"
        >
          {checking ? (
            <>
              Use the latest code for{" "}
              <strong className="break-all text-notator-text">{address}</strong>
              . It expires in five minutes.
            </>
          ) : (
            <>
              Your first sign-in creates a free account with 20 MB for your
              songs. Your email stays private.
            </>
          )}
        </p>
        <label
          htmlFor={checking ? "login-otp-input" : "login-email-input"}
          className="mb-1.5 block text-sm font-semibold text-notator-text"
        >
          {checking ? "Six-digit code" : "Email address"}
        </label>
        {checking ? (
          <input
            key="code"
            ref={input}
            id="login-otp-input"
            name="code"
            type="text"
            inputMode="numeric"
            pattern="[0-9]{6}"
            autoComplete="one-time-code"
            required
            readOnly={!!pending}
            placeholder="000000"
            aria-describedby="login-instructions login-feedback"
            aria-invalid={!!error}
            value={otp}
            onChange={(e) => {
              setOtp(e.target.value.replace(/\D/g, "").slice(0, 6));
              setError(null);
            }}
            className={`${fieldClass} text-center font-mono text-2xl tracking-[0.35em]`}
          />
        ) : (
          <input
            key="email"
            ref={input}
            id="login-email-input"
            name="email"
            type="email"
            autoComplete="email"
            inputMode="email"
            autoCapitalize="none"
            spellCheck={false}
            required
            readOnly={!!pending}
            maxLength={254}
            placeholder="you@example.com"
            aria-describedby="login-instructions login-feedback"
            aria-invalid={!!error}
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              setError(null);
            }}
            className={fieldClass}
          />
        )}
        <div id="login-feedback" aria-live="polite">
          {error && (
            <p role="alert" className="mt-3 text-sm text-notator-red">
              {error}
            </p>
          )}
          {resent && (
            <p className="mt-3 text-sm text-notator-green">New code sent.</p>
          )}
        </div>
        <button
          type="submit"
          disabled={!!pending || (checking ? otp.length !== 6 : !address)}
          className="mt-4 min-h-11 w-full cursor-pointer rounded-md bg-notator-accent px-4 py-2.5 text-sm font-bold text-notator-bg-deep hover:brightness-110 disabled:cursor-default disabled:opacity-60"
          id={checking ? "login-submit-otp" : "login-submit-email"}
        >
          {checking
            ? pending === "verify"
              ? "Signing in…"
              : "Sign in"
            : pending === "send"
              ? "Sending…"
              : "Send sign-in code"}
        </button>
        {checking ? (
          <div className="mt-2 flex flex-wrap items-center justify-between gap-x-2">
            <button
              type="button"
              disabled={!!pending}
              onClick={() => {
                setStep("email");
                setOtp("");
                setError(null);
                setResent(false);
                setSeconds(0);
              }}
              className={actionClass}
              id="login-back-btn"
            >
              Change email
            </button>
            <button
              type="button"
              disabled={!!pending || seconds > 0}
              onClick={sendCode}
              className={actionClass}
              id="login-resend-btn"
            >
              {pending === "send"
                ? "Sending…"
                : seconds
                  ? `Resend in ${remaining}`
                  : "Resend code"}
            </button>
          </div>
        ) : (
          <div className="mt-3 text-center">
            <p className="text-xs text-notator-text-muted">
              We’ll email a one-time code. No password needed.
            </p>
            <button
              type="button"
              className={actionClass}
              disabled={!!pending}
              onClick={() => {
                if (!address || !input.current?.validity.valid) {
                  setError("Enter the email address that received the code.");
                  input.current?.focus();
                  return;
                }
                setError(null);
                setStep("otp");
              }}
            >
              I already have a code
            </button>
          </div>
        )}
      </form>
    </NativeDialog>
  );
}

export function LoginModal({ isOpen, ...props }: LoginModalProps) {
  return isOpen ? <LoginModalForm {...props} /> : null;
}
