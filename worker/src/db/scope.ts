/**
 * Scoping for tables that predate multi-tenancy (workspace_llm_settings, news_snapshots,
 * template_assignments, post_templates). See migrations/0013_user_scoped_settings.sql.
 *
 *   - Tenant with a connected Google Sheet  -> shared workspace row: (spreadsheet_id = sid, user_id = '')
 *   - Tenant without a sheet (D1-only)      -> per-user row:         (spreadsheet_id = '',  user_id = email)
 */
export interface DataScope {
  spreadsheetId: string;
  userId: string;
}

export function resolveScope(spreadsheetId: string | undefined | null, userId: string | undefined | null): DataScope {
  const sid = String(spreadsheetId ?? '').trim();
  return { spreadsheetId: sid, userId: sid ? '' : String(userId ?? '').trim() };
}
