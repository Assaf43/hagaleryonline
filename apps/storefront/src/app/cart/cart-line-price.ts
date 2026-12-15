import type { CartLine } from '@hg/models';

/**
 * The unit price struck next to a cart line's `unitPrice` (decision 118): the server's `struckUnitPrice` — the regular
 * or compare-at price under a sale, the guest price a member price beats — only when it is above what is charged.
 */
export function struckUnitPrice(line: CartLine): number | null {
  return line.struckUnitPrice !== null && line.struckUnitPrice > line.unitPrice ? line.struckUnitPrice : null;
}

/** Red only for a sale (decision 63): a struck price that is not a member price's. */
export function isSaleLine(line: CartLine): boolean {
  return !line.atMemberPrice && struckUnitPrice(line) !== null;
}
