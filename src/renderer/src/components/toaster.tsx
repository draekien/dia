import { Toast as BaseToast } from '@base-ui/react/toast'
import { Toast, ToastProvider } from '@renderer/components/toast'
import type * as React from 'react'

/**
 * The app-wide toast manager. Call `toast.add({ title, description, type })` to show a toast and
 * `toast.close(id)` to dismiss it, from a component or from code outside React. It returns the
 * toast's id.
 */
export const toast = BaseToast.createToastManager()

/**
 * Mounts the toast stack for {@link toast} around its children. `main.tsx` renders it once around
 * the app; a test renders it around the component under test to see the toasts it raises.
 */
export function Toaster({ children }: { readonly children: React.ReactNode }): React.ReactElement {
  return (
    <ToastProvider toastManager={toast}>
      {children}
      <Toast />
    </ToastProvider>
  )
}
