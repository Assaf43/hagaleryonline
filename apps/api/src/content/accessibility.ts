import type { AccessibilityCoordinator } from '@hg/models';

interface CoordinatorRow {
  a11yCoordinatorName: string | null;
  a11yCoordinatorPhone: string | null;
  a11yCoordinatorEmail: string | null;
}

/** The coordinator shown on the accessibility statement: null while no name is set (phone / e-mail alone are not shown). */
export function accessibilityCoordinator(row: CoordinatorRow): AccessibilityCoordinator | null {
  const name = row.a11yCoordinatorName?.trim();
  if (!name) return null;
  return { name, phone: row.a11yCoordinatorPhone || null, email: row.a11yCoordinatorEmail || null };
}
