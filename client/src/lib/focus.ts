/**
 * After a form refuses a submit, moves focus to its first invalid field once
 * React has marked it, so a keyboard or screen-reader user lands on the error.
 */
export function focusFirstInvalid(form: HTMLFormElement | null): void {
  requestAnimationFrame(() => form?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
}
