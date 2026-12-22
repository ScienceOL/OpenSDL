import type { ButtonHTMLAttributes, ReactNode } from "react";
export function Button({
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: string;
  size?: string;
}) {
  return <button {...props}>{children}</button>;
}
export function StatefulButton({
  children,
  state,
  loadingText,
  errorText,
  successText,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  state?: string;
  loadingText?: ReactNode;
  errorText?: ReactNode;
  successText?: ReactNode;
}) {
  return (
    <Button {...props}>
      {state === "loading"
        ? loadingText
        : state === "error"
          ? errorText
          : state === "success"
            ? successText
            : children}
    </Button>
  );
}
