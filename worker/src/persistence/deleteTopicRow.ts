/**
 * Deletes a topic: local (D1) rows first, then the optional Google Sheet rows.
 * The D1 delete is the source of truth; once it succeeded the topic is gone for the user, so a Sheets
 * failure is logged and reported as a warning instead of throwing a misleading "delete failed" error.
 */
export interface DeleteTopicRowDeps {
  deleteLocal: () => Promise<unknown>;
  /** Omit when no Google Sheet is connected. */
  deleteSheet?: () => Promise<unknown>;
  log?: (message: string, error: unknown) => void;
}

export interface DeleteTopicRowResult {
  success: true;
  /** Set when the Sheets cleanup failed after the local delete succeeded. */
  sheetWarning?: string;
}

export async function deleteTopicRow(deps: DeleteTopicRowDeps): Promise<DeleteTopicRowResult> {
  await deps.deleteLocal();
  if (!deps.deleteSheet) return { success: true };
  try {
    await deps.deleteSheet();
  } catch (error) {
    (deps.log ?? ((m, e) => console.error(m, e)))('[deleteRow] Sheets cleanup failed after local delete', error);
    return {
      success: true,
      sheetWarning: 'The topic was deleted, but removing it from the connected Google Sheet failed. You may need to remove that row manually.',
    };
  }
  return { success: true };
}
