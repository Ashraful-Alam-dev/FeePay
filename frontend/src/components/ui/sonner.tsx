"use client";

import { Toaster as Sonner, type ToasterProps } from "sonner";

/** In-app toasts (no browser alert/confirm). Top-center on phones, bottom-right on desktop. */
export function Toaster(props: ToasterProps) {
  return (
    <Sonner
      theme="light"
      richColors
      closeButton
      position="bottom-right"
      mobileOffset={{ top: 12 }}
      toastOptions={{ classNames: { toast: "font-sans" } }}
      style={{ "--width": "min(356px, calc(100vw - 24px))" } as React.CSSProperties}
      {...props}
    />
  );
}
