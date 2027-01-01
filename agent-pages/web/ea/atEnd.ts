// Restored text starts with the caret at the end. A redraw must leave the user's selection alone.
export function atEnd(field: HTMLTextAreaElement | null) {
  if (field?.value) field.setSelectionRange(field.value.length, field.value.length);
}
