"use client";

import { createPortal } from "react-dom";
import { LoginModal } from "@/components/auth/LoginModal";

// Mounted only after a sign-in click. Keep the app dialog outside the
// editorial typography, even when the button is inside a dark landing section.
export function SiteLogin({ onClose, onSuccess }: { onClose: () => void; onSuccess?: () => void }) {
  return createPortal(<LoginModal isOpen onClose={onClose} onSuccess={onSuccess} />, document.body);
}
