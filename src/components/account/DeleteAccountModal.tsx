"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthProvider";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";

type DeleteAccountModalProps = {
  open: boolean;
  onClose: () => void;
};

export default function DeleteAccountModal(props: DeleteAccountModalProps) {
  return props.open ? <DeleteDialog {...props} /> : null;
}

function DeleteDialog({ onClose }: DeleteAccountModalProps) {
  const { logout } = useAuth();
  const router = useRouter();
  const online = useOnlineStatus();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const pending = useRef(false);
  const [text, setText] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const title = useId();
  const description = useId();
  const confirmed = text.trim().toLowerCase() === "confirmdeletion";

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    cancelRef.current?.focus();
    return () => dialog.close();
  }, []);

  async function confirm() {
    if (pending.current || !online || !confirmed) return;
    pending.current = true;
    setDeleting(true);
    setError(null);
    try {
      const res = await fetch("/api/medusa/customers/delete-account", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: "confirmdeletion" }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data?.error || "We couldn't delete your account. Please try again.");
        return;
      }
      await logout().catch(() => undefined);
      onClose();
      toast.success("Your account has been deleted");
      router.push("/");
    } catch {
      setError("We couldn't delete your account. Please try again.");
    } finally {
      pending.current = false;
      setDeleting(false);
    }
  }

  return (
    <dialog ref={dialogRef} aria-labelledby={title} aria-describedby={description}
      onCancel={event => { event.preventDefault(); if (!pending.current) onClose(); }}
      className="fixed inset-x-0 bottom-0 top-auto m-0 max-h-[85dvh] w-full max-w-none overflow-auto overscroll-contain rounded-t-3xl border border-slate-200 bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-left text-[#17372f] shadow-2xl backdrop:bg-[#102820]/55 sm:inset-0 sm:m-auto sm:h-fit sm:max-w-md sm:rounded-3xl sm:p-6">
      <div className="flex items-start gap-4">
        <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-rose-50 text-[#982f32]">
          <Trash2 size={20} aria-hidden="true" />
        </span>
        <div>
          <h2 id={title} className="text-xl font-bold tracking-tight">Delete your account?</h2>
          <p id={description} className="mt-1.5 text-sm leading-6 text-slate-600">
            This is permanent and cannot be undone. Your profile, saved addresses, wishlist, notifications and
            device registrations will be deleted, and you will lose any reward points. Order and invoice records
            are kept only as long as the law requires.
          </p>
        </div>
      </div>
      <label className="mt-4 block text-sm font-medium text-slate-800">
        Type <span className="font-bold">confirmdeletion</span> to confirm
        <input
          value={text}
          onChange={event => setText(event.target.value)}
          disabled={deleting}
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          className="mt-1.5 block min-h-11 w-full rounded-xl border border-slate-300 px-3 text-base focus-visible:outline-2 focus-visible:outline-[#982f32]"
        />
      </label>
      {!online && <p role="status" className="mt-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">Reconnect to the internet to delete your account.</p>}
      {error && online && <p role="alert" className="mt-4 rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
      <div className="mt-5 grid gap-2 sm:grid-cols-2">
        <button ref={cancelRef} type="button" onClick={onClose} disabled={deleting}
          className="min-h-11 rounded-xl border border-[#d8e5d6] bg-white px-4 py-2 text-sm font-semibold text-[#155344] hover:bg-[#f4f8f1] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#155344] disabled:opacity-60">
          Keep my account
        </button>
        <button type="button" disabled={deleting || !online || !confirmed} aria-busy={deleting} onClick={() => void confirm()}
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#982f32] px-4 py-2 text-sm font-semibold text-white hover:bg-[#802528] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#982f32] disabled:opacity-60">
          {deleting && <Loader2 size={16} className="motion-safe:animate-spin" aria-hidden="true" />}
          {deleting ? "Deleting…" : "Delete account"}
        </button>
      </div>
    </dialog>
  );
}
