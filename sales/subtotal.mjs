// Synthetic subtotal shared by the Next.js preview and the local report.
/** @param {number} batch */
export function subtotalCents(batch) {
  return ((batch * 47 + 13) % 997) + 1;
}
