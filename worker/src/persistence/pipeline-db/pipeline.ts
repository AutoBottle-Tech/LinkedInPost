import type { PostTemplate, SheetRow } from '../../generation/types';
import { resolveScope } from '../../db/scope';
import { buildTopicKey, mergePipelineVariantsWithSelection, type BulkCampaignSheetPostInput } from '../drafts';
import type { SheetsGateway } from '../drafts';
import { mergeTopicWithPipeline, pipelineDbRowToFields, pipelineFieldsFromGooglePipelineRow, sheetRowToPipelineColumns } from './mappers';
import type { PipelineStateDbRow } from './types';

/**
 * Deterministic A/B test group assignment using a simple hash of the rowId.
 * Returns 'A' or 'B' consistently for the same input.
 */
export function getRandomizedTestGroup(rowId: string): string {
  const id = String(rowId || '').trim();
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = ((hash << 5) - hash + id.charCodeAt(i)) | 0;
  }
  return (Math.abs(hash) % 2) === 0 ? 'A' : 'B';
}

/**
 * Atomic upsert on PRIMARY KEY (user_id, topic_id).
 *
 * Deliberately NOT `INSERT OR REPLACE`: REPLACE deletes and re-inserts the row, so a client holding a stale copy
 * of the row (it was loaded before generation / content review ran) silently wiped server-owned columns on its
 * next save (pattern + generation-run metadata, the content-review verdict) and reset `created_at`.
 * Here those server-owned columns keep their stored value whenever the incoming row has none; everything the
 * user edits is overwritten as before. `publish_error` is cleared on every save, as it was with REPLACE.
 */
const INSERT_PIPELINE_ROW_SQL = `
INSERT INTO pipeline_state (
  user_id, spreadsheet_id, topic_id, topic_key, topic, date, status,
  variant1, variant2, variant3, variant4,
  image_link1, image_link2, image_link3, image_link4,
  selected_text, selected_image_id, selected_image_urls_json,
  post_time, email_to, email_cc, email_bcc, email_subject,
  topic_generation_rules, generation_template_id, published_at,
  topic_delivery_channel, topic_generation_model,
  content_review_fingerprint, content_review_at, content_review_json,
  generation_run_id, pattern_id, pattern_name, pattern_rationale,
  carousel_plans_json, image_alt_texts_json
) VALUES (
  ?1, ?2, ?3, ?4, ?5, ?6, ?7,
  ?8, ?9, ?10, ?11,
  ?12, ?13, ?14, ?15,
  ?16, ?17, ?18,
  ?19, ?20, ?21, ?22, ?23,
  ?24, ?25, ?26,
  ?27, ?28,
  ?29, ?30, ?31,
  ?32, ?33, ?34, ?35,
  ?36, ?37
)
ON CONFLICT (user_id, topic_id) DO UPDATE SET
  spreadsheet_id = excluded.spreadsheet_id,
  topic_key = excluded.topic_key,
  topic = excluded.topic,
  date = excluded.date,
  status = excluded.status,
  variant1 = excluded.variant1,
  variant2 = excluded.variant2,
  variant3 = excluded.variant3,
  variant4 = excluded.variant4,
  image_link1 = excluded.image_link1,
  image_link2 = excluded.image_link2,
  image_link3 = excluded.image_link3,
  image_link4 = excluded.image_link4,
  selected_text = excluded.selected_text,
  selected_image_id = excluded.selected_image_id,
  selected_image_urls_json = excluded.selected_image_urls_json,
  post_time = excluded.post_time,
  email_to = excluded.email_to,
  email_cc = excluded.email_cc,
  email_bcc = excluded.email_bcc,
  email_subject = excluded.email_subject,
  topic_generation_rules = excluded.topic_generation_rules,
  generation_template_id = excluded.generation_template_id,
  published_at = excluded.published_at,
  topic_delivery_channel = excluded.topic_delivery_channel,
  topic_generation_model = excluded.topic_generation_model,
  content_review_fingerprint = CASE WHEN excluded.content_review_fingerprint <> '' THEN excluded.content_review_fingerprint ELSE pipeline_state.content_review_fingerprint END,
  content_review_at = COALESCE(excluded.content_review_at, pipeline_state.content_review_at),
  content_review_json = CASE WHEN excluded.content_review_json <> '' THEN excluded.content_review_json ELSE pipeline_state.content_review_json END,
  generation_run_id = CASE WHEN excluded.generation_run_id <> '' THEN excluded.generation_run_id ELSE pipeline_state.generation_run_id END,
  pattern_id = CASE WHEN excluded.pattern_id <> '' THEN excluded.pattern_id ELSE pipeline_state.pattern_id END,
  pattern_name = CASE WHEN excluded.pattern_name <> '' THEN excluded.pattern_name ELSE pipeline_state.pattern_name END,
  pattern_rationale = CASE WHEN excluded.pattern_rationale <> '' THEN excluded.pattern_rationale ELSE pipeline_state.pattern_rationale END,
  carousel_plans_json = excluded.carousel_plans_json,
  image_alt_texts_json = excluded.image_alt_texts_json,
  publish_error = '',
  updated_at = datetime('now')
`;

const UPDATE_EMAIL_FIELDS_SQL = `
UPDATE pipeline_state
SET email_to = ?1, email_cc = ?2, email_bcc = ?3, email_subject = ?4, updated_at = datetime('now')
WHERE user_id = ?5 AND topic_id = ?6
`;

function normalizeStatus(value: string | null | undefined): string {
  return String(value ?? '').trim().toLowerCase();
}

function pipelineDbRowIsDisplayEmpty(p: PipelineStateDbRow): boolean {
  const st = normalizeStatus(p.status);
  if (st && st !== 'pending') {
    return false;
  }
  const variants = [p.variant1, p.variant2, p.variant3, p.variant4].map((v) => String(v ?? '').trim());
  if (variants.some(Boolean)) {
    return false;
  }
  if (String(p.selected_text ?? '').trim()) {
    return false;
  }
  return true;
}

function pickGoogleSheetFieldsForD1(
  draftValues: string[] | undefined,
  postValues: string[] | undefined,
  topicId: string,
  topic: string,
  date: string,
): ReturnType<typeof pipelineFieldsFromGooglePipelineRow> | null {
  const postF = postValues ? pipelineFieldsFromGooglePipelineRow(postValues, topicId, topic, date) : null;
  const draftF = draftValues ? pipelineFieldsFromGooglePipelineRow(draftValues, topicId, topic, date) : null;
  if (postF && normalizeStatus(postF.status) === 'published') {
    return postF;
  }
  if (draftF) {
    return draftF;
  }
  return postF;
}

function bindPipelineInsert(stmt: D1PreparedStatement, userId: string, spreadsheetId: string, row: SheetRow): D1PreparedStatement {
  const c = sheetRowToPipelineColumns(spreadsheetId, row);
  const topicKey = buildTopicKey(row.topic, row.date);
  return stmt.bind(
    userId,           // ?1 user_id
    c.spreadsheet_id, // ?2 spreadsheet_id
    c.topic_id,       // ?3 topic_id
    topicKey,         // ?4 topic_key
    c.topic,          // ?5 topic
    c.date,           // ?6 date
    c.status,         // ?7 status
    c.variant1,       // ?8
    c.variant2,       // ?9
    c.variant3,       // ?10
    c.variant4,       // ?11
    c.image_link1,    // ?12
    c.image_link2,    // ?13
    c.image_link3,    // ?14
    c.image_link4,    // ?15
    c.selected_text,  // ?16
    c.selected_image_id, // ?17
    c.selected_image_urls_json, // ?18
    c.post_time,      // ?19
    c.email_to,       // ?20
    c.email_cc,       // ?21
    c.email_bcc,      // ?22
    c.email_subject,  // ?23
    c.topic_generation_rules, // ?24
    c.generation_template_id, // ?25
    c.published_at,   // ?26
    c.topic_delivery_channel, // ?27
    c.topic_generation_model, // ?28
    c.content_review_fingerprint, // ?29
    c.content_review_at, // ?30
    c.content_review_json, // ?31
    c.generation_run_id, // ?32
    c.pattern_id,     // ?33
    c.pattern_name,   // ?34
    c.pattern_rationale, // ?35
    c.carousel_plans_json, // ?36
    c.image_alt_texts_json, // ?37
  );
}

function pipelineUpsertStatement(db: D1Database, userId: string, spreadsheetId: string, row: SheetRow): D1PreparedStatement {
  return bindPipelineInsert(db.prepare(INSERT_PIPELINE_ROW_SQL), userId, spreadsheetId, row);
}

export class PipelineStore {
  constructor(private readonly db: D1Database, private readonly userId: string = '') {}

  async ensureWorkspace(spreadsheetId: string): Promise<void> {
    if (!String(spreadsheetId || '').trim()) return; // D1-only tenant: no workspace row needed
    await this.db
      .prepare(`INSERT OR IGNORE INTO workspaces (spreadsheet_id) VALUES (?)`)
      .bind(spreadsheetId)
      .run();
  }

  async deletePipelineRow(_spreadsheetId: string, topicId: string): Promise<void> {
    const id = String(topicId || '').trim();
    if (!id) return;
    await this.db
      .prepare(`DELETE FROM pipeline_state WHERE user_id = ? AND topic_id = ?`)
      .bind(this.userId, id)
      .run();
  }

  private async fetchPipelineMapByTopicIds(
    _spreadsheetId: string,
    topicIds: string[],
  ): Promise<Map<string, PipelineStateDbRow>> {
    const map = new Map<string, PipelineStateDbRow>();
    const ids = [...new Set(topicIds.map((t) => String(t || '').trim()).filter(Boolean))];
    if (ids.length === 0) {
      return map;
    }
    const chunkSize = 80;
    for (let i = 0; i < ids.length; i += chunkSize) {
      const chunk = ids.slice(i, i + chunkSize);
      const ph = chunk.map(() => '?').join(',');
      const stmt = this.db.prepare(
        `SELECT * FROM pipeline_state WHERE user_id = ? AND topic_id IN (${ph})`,
      );
      const bound = stmt.bind(this.userId, ...chunk);
      const res = await bound.all<PipelineStateDbRow>();
      for (const r of res.results ?? []) {
        map.set(r.topic_id, r);
      }
    }
    return map;
  }

  /**
   * All rows for the caller. D1-only tenants (no spreadsheet) read straight from D1; sheet-backed
   * tenants merge Sheets + D1 and fall back to D1 when Google rejects the read (e.g. 403).
   */
  async listRows(sheets: SheetsGateway, spreadsheetId: string): Promise<SheetRow[]> {
    const sid = String(spreadsheetId || '').trim();
    if (!sid) {
      return this.getRowsByUserId();
    }
    try {
      return await this.getMergedRows(sheets, sid);
    } catch (e) {
      console.error('[pipeline.listRows] Sheets merge failed, falling back to D1:', e);
      return this.getRowsByUserId();
    }
  }

  async getMergedRows(sheets: SheetsGateway, spreadsheetId: string): Promise<SheetRow[]> {
    if (!String(spreadsheetId || '').trim()) {
      return this.getRowsByUserId();
    }
    await sheets.ensurePipelineSheets(spreadsheetId);
    await this.ensureWorkspace(spreadsheetId);

    const topics = await sheets.getTopicsInOrder(spreadsheetId, { skipEnsure: true });
    const topicIds = topics.map((t) => {
      const id = String(t.topicId || '').trim();
      if (!id) {
        throw new Error('Every Topics row must have a Topic Id in column C. Add topics via the app or fill UUIDs.');
      }
      return id;
    });
    let pipelineMap = await this.fetchPipelineMapByTopicIds(spreadsheetId, topicIds);
    const { draftByTopicKey, postByTopicKey } = await sheets.getGooglePipelineSheetMaps(spreadsheetId, {
      skipEnsure: true,
    });

    const hydrateUpserts: SheetRow[] = [];
    for (const t of topics) {
      const id = String(t.topicId || '').trim();
      const key = buildTopicKey(t.topic, t.date);
      const p = pipelineMap.get(id);
      const draftVals = draftByTopicKey.get(key);
      const postVals = postByTopicKey.get(key);
      const fields = pickGoogleSheetFieldsForD1(draftVals, postVals, id, t.topic, t.date);
      if (!fields) {
        continue;
      }
      const needsHydrate = !p || pipelineDbRowIsDisplayEmpty(p);
      if (!needsHydrate) {
        continue;
      }
      const sheetCh = String(fields.topicDeliveryChannel || '').trim();
      const sheetModel = String(fields.topicGenerationModel || '').trim();
      const mergedFields = {
        ...fields,
        topicDeliveryChannel: sheetCh || (p ? String(p.topic_delivery_channel ?? '').trim() : ''),
        topicGenerationModel: sheetModel || (p ? String(p.topic_generation_model ?? '').trim() : ''),
      };
      const sourceSheet: SheetRow['sourceSheet'] =
        normalizeStatus(mergedFields.status) === 'published' ? 'Post' : 'Draft';
      hydrateUpserts.push({
        rowIndex: t.rowIndex,
        sourceSheet,
        topicRowIndex: t.rowIndex,
        ...mergedFields,
      });
    }

    if (hydrateUpserts.length > 0) {
      await Promise.all(hydrateUpserts.map((row) => this.upsertFull(spreadsheetId, row)));
      pipelineMap = await this.fetchPipelineMapByTopicIds(spreadsheetId, topicIds);
    }

    return topics.map((t) => {
      const id = String(t.topicId || '').trim();
      const p = pipelineMap.get(id);
      return mergeTopicWithPipeline(t, p);
    });
  }

  async getRowByTopicId(
    sheets: SheetsGateway,
    spreadsheetId: string,
    topicId: string,
  ): Promise<SheetRow | null> {
    const id = String(topicId || '').trim();
    if (!id) return null;
    const rows = await this.listRows(sheets, spreadsheetId);
    return rows.find((r) => String(r.topicId || '').trim() === id) ?? null;
  }

  /** Single row straight from D1 (no Sheets involvement). */
  async getRowByTopicIdFromD1(topicId: string): Promise<SheetRow | null> {
    const id = String(topicId || '').trim();
    if (!id) return null;
    const row = await this.db
      .prepare(`SELECT * FROM pipeline_state WHERE user_id = ?1 AND topic_id = ?2`)
      .bind(this.userId, id)
      .first<PipelineStateDbRow>();
    return row ? this.dbRowToSheetRow(row) : null;
  }

  /** True when this user owns a pipeline row with the given topic id. */
  async rowExistsForUser(topicId: string): Promise<boolean> {
    const id = String(topicId || '').trim();
    if (!id) return false;
    const row = await this.db
      .prepare(`SELECT 1 AS ok FROM pipeline_state WHERE user_id = ?1 AND topic_id = ?2`)
      .bind(this.userId, id)
      .first<{ ok: number }>();
    return Boolean(row);
  }

  /**
   * Atomically move a row to 'Publishing' when its current status is one of `fromStatuses`
   * (case-insensitive). Returns false when another execution already claimed it / status changed,
   * which makes scheduled publishing idempotent.
   */
  async claimRowForPublish(topicId: string, fromStatuses: string[]): Promise<boolean> {
    const id = String(topicId || '').trim();
    const statuses = fromStatuses.map((s) => s.trim().toLowerCase()).filter(Boolean);
    if (!id || statuses.length === 0) return false;
    const ph = statuses.map((_, i) => `?${i + 3}`).join(',');
    const res = await this.db
      .prepare(
        `UPDATE pipeline_state
         SET status = 'Publishing', publish_error = '', updated_at = datetime('now')
         WHERE user_id = ?1 AND topic_id = ?2 AND lower(trim(status)) IN (${ph})`,
      )
      .bind(this.userId, id, ...statuses)
      .run();
    return Number(res.meta?.changes ?? 0) > 0;
  }

  /**
   * Record a failed publish. Without `restoreStatus` the row becomes 'Failed'; with it (republish of an
   * already-published row) the previous status is kept and only the error text is stored.
   */
  async markRowPublishFailed(topicId: string, error: string, restoreStatus?: string): Promise<void> {
    const id = String(topicId || '').trim();
    if (!id) return;
    await this.db
      .prepare(
        `UPDATE pipeline_state
         SET status = ?3, publish_error = ?4, updated_at = datetime('now')
         WHERE user_id = ?1 AND topic_id = ?2`,
      )
      .bind(this.userId, id, restoreStatus || 'Failed', String(error || '').slice(0, 1000))
      .run();
  }

  /** Last-resort minimal write used when the full upsert after a successful publish keeps failing. */
  async forceStatusPublished(topicId: string, publishedAtIso: string): Promise<void> {
    const id = String(topicId || '').trim();
    if (!id) return;
    await this.db
      .prepare(
        `UPDATE pipeline_state
         SET status = 'Published', published_at = ?3, publish_error = '', updated_at = datetime('now')
         WHERE user_id = ?1 AND topic_id = ?2`,
      )
      .bind(this.userId, id, publishedAtIso)
      .run();
  }

  private dbRowToSheetRow(row: PipelineStateDbRow): SheetRow {
    return {
      rowIndex: 0,
      sourceSheet: (row.status?.toLowerCase() === 'published' ? 'Post' : 'Draft') as SheetRow['sourceSheet'],
      ...pipelineDbRowToFields(row),
    };
  }

  async upsertFull(spreadsheetId: string, row: SheetRow): Promise<void> {
    if (spreadsheetId) await this.ensureWorkspace(spreadsheetId);
    await pipelineUpsertStatement(this.db, this.userId, spreadsheetId, row).run();
  }

  async saveDraftVariants(
    spreadsheetId: string,
    row: SheetRow,
    variants: string[],
    previewSelection?: {
      selectedText: string;
      selectedImageId: string;
      selectedImageUrlsJson: string;
    },
  ): Promise<SheetRow> {
    const v1 = variants[0] ?? '';
    const v2 = variants[1] ?? '';
    const v3 = variants[2] ?? '';
    const v4 = variants[3] ?? '';
    const next: SheetRow = {
      ...row,
      status: 'Drafted',
      variant1: v1,
      variant2: v2,
      variant3: v3,
      variant4: v4,
    };
    if (previewSelection) {
      next.selectedText = previewSelection.selectedText;
      next.selectedImageId = previewSelection.selectedImageId;
      next.selectedImageUrlsJson = previewSelection.selectedImageUrlsJson;
    } else if (!String(row.selectedText || '').trim() && String(v1).trim()) {
      next.selectedText = v1;
    }
    await this.upsertFull(spreadsheetId, next);
    return next;
  }

  async updateRowStatus(
    spreadsheetId: string,
    row: SheetRow,
    status: string,
    selectedText: string,
    selectedImageId: string,
    postTime: string,
    emailTo = '',
    emailCc = '',
    emailBcc = '',
    emailSubject = '',
    selectedImageUrlsJson = '',
  ): Promise<{ success: true }> {
    let next: SheetRow = {
      ...row,
      status: status || 'Pending',
      selectedText,
      selectedImageId,
      postTime,
      emailTo,
      emailCc,
      emailBcc,
      emailSubject,
      selectedImageUrlsJson,
    };

    if (status === 'Approved') {
      const merged = mergePipelineVariantsWithSelection(
        row.variant1 || '',
        row.variant2 || '',
        row.variant3 || '',
        row.variant4 || '',
        row.imageLink1 || '',
        row.imageLink2 || '',
        row.imageLink3 || '',
        row.imageLink4 || '',
        selectedText,
        selectedImageId,
        selectedImageUrlsJson,
      );
      next = {
        ...next,
        variant1: merged.variant1,
        variant2: merged.variant2,
        variant3: merged.variant3,
        variant4: merged.variant4,
        imageLink1: merged.imageLink1,
        imageLink2: merged.imageLink2,
        imageLink3: merged.imageLink3,
        imageLink4: merged.imageLink4,
      };
    }

    await this.upsertFull(spreadsheetId, next);
    return { success: true };
  }

  async saveEmailFields(
    _spreadsheetId: string,
    row: SheetRow,
    emailTo: string,
    emailCc: string,
    emailBcc: string,
    emailSubject: string,
  ): Promise<{ success: true }> {
    const topicId = String(row.topicId || '').trim();
    await this.db
      .prepare(UPDATE_EMAIL_FIELDS_SQL)
      .bind(emailTo, emailCc, emailBcc, emailSubject, this.userId, topicId)
      .run();
    return { success: true };
  }

  async saveTopicGenerationRules(spreadsheetId: string, row: SheetRow, topicRules: string): Promise<SheetRow> {
    const next = { ...row, topicGenerationRules: topicRules };
    await this.upsertFull(spreadsheetId, next);
    return next;
  }

  async saveGenerationTemplateId(spreadsheetId: string, row: SheetRow, generationTemplateId: string): Promise<SheetRow> {
    const value = String(generationTemplateId || '').trim();
    const next = { ...row, generationTemplateId: value };
    await this.upsertFull(spreadsheetId, next);
    return next;
  }

  /** Persists the carousel plans JSON ('' clears) on the draft row. */
  async saveCarouselPlans(spreadsheetId: string, row: SheetRow, carouselPlansJson: string): Promise<SheetRow> {
    const next: SheetRow = { ...row, carouselPlansJson };
    await this.upsertFull(spreadsheetId, next);
    return next;
  }

  /** Persists per-image alt texts (JSON array aligned to selected image URLs; '' clears). */
  async saveImageAltTexts(spreadsheetId: string, row: SheetRow, imageAltTextsJson: string): Promise<SheetRow> {
    const next: SheetRow = { ...row, imageAltTextsJson };
    await this.upsertFull(spreadsheetId, next);
    return next;
  }

  async savePatternMetadata(
    spreadsheetId: string,
    row: SheetRow,
    meta: {
      generationRunId: string;
      patternId: string;
      patternName: string;
      patternRationale: string;
    },
  ): Promise<SheetRow> {
    const next: SheetRow = {
      ...row,
      generationRunId: meta.generationRunId,
      patternId: meta.patternId,
      patternName: meta.patternName,
      patternRationale: meta.patternRationale,
    };
    await this.upsertFull(spreadsheetId, next);

    const topicId = String(row.topicId || '').trim();
    const testGroup = getRandomizedTestGroup(topicId);
    const scope = resolveScope(spreadsheetId, this.userId);
    await this.db
      .prepare(
        `INSERT OR REPLACE INTO template_assignments (
          spreadsheet_id, user_id, topic_id, generation_run_id,
          pattern_id, pattern_name, pattern_rationale, test_group
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
      )
      .bind(
        scope.spreadsheetId,
        scope.userId,
        topicId,
        meta.generationRunId,
        meta.patternId,
        meta.patternName,
        meta.patternRationale,
        testGroup,
      )
      .run();

    return next;
  }

  async getTemplateAssignment(
    spreadsheetId: string,
    topicId: string,
  ): Promise<{
    generationRunId: string;
    patternId: string;
    patternName: string;
    patternRationale: string;
    testGroup: string;
  } | null> {
    const tid = String(topicId || '').trim();
    if (!tid) return null;
    const scope = resolveScope(spreadsheetId, this.userId);
    const row = await this.db
      .prepare(
        `SELECT generation_run_id, pattern_id, pattern_name, pattern_rationale, test_group
         FROM template_assignments WHERE spreadsheet_id = ?1 AND user_id = ?2 AND topic_id = ?3`,
      )
      .bind(scope.spreadsheetId, scope.userId, tid)
      .first<{
        generation_run_id: string;
        pattern_id: string;
        pattern_name: string;
        pattern_rationale: string;
        test_group: string;
      }>();
    if (!row) return null;
    return {
      generationRunId: row.generation_run_id,
      patternId: row.pattern_id,
      patternName: row.pattern_name,
      patternRationale: row.pattern_rationale,
      testGroup: row.test_group,
    };
  }

  async listTemplateAssignments(
    spreadsheetId: string,
  ): Promise<
    Array<{
      topicId: string;
      generationRunId: string;
      patternId: string;
      patternName: string;
      patternRationale: string;
      testGroup: string;
      assignedAt: string;
    }>
  > {
    const scope = resolveScope(spreadsheetId, this.userId);
    const res = await this.db
      .prepare(
        `SELECT topic_id, generation_run_id, pattern_id, pattern_name, pattern_rationale, test_group, assigned_at
         FROM template_assignments WHERE spreadsheet_id = ?1 AND user_id = ?2 ORDER BY assigned_at DESC`,
      )
      .bind(scope.spreadsheetId, scope.userId)
      .all<{
        topic_id: string;
        generation_run_id: string;
        pattern_id: string;
        pattern_name: string;
        pattern_rationale: string;
        test_group: string;
        assigned_at: string;
      }>();
    return (res.results ?? []).map((r) => ({
      topicId: r.topic_id,
      generationRunId: r.generation_run_id,
      patternId: r.pattern_id,
      patternName: r.pattern_name,
      patternRationale: r.pattern_rationale,
      testGroup: r.test_group,
      assignedAt: r.assigned_at,
    }));
  }

  async saveTopicDeliveryPreferences(
    spreadsheetId: string,
    row: SheetRow,
    prefs: { topicDeliveryChannel?: string; topicGenerationModel?: string },
  ): Promise<SheetRow> {
    let next: SheetRow = { ...row };
    if (prefs.topicDeliveryChannel !== undefined) {
      next = { ...next, topicDeliveryChannel: String(prefs.topicDeliveryChannel || '').trim() };
    }
    if (prefs.topicGenerationModel !== undefined) {
      next = { ...next, topicGenerationModel: String(prefs.topicGenerationModel || '').trim() };
    }
    await this.upsertFull(spreadsheetId, next);
    return next;
  }

  async updatePostSchedule(spreadsheetId: string, row: SheetRow, postTime: string): Promise<{ success: true }> {
    await this.upsertFull(spreadsheetId, { ...row, postTime });
    return { success: true };
  }

  async createDraftFromPublished(
    sheets: SheetsGateway,
    spreadsheetId: string,
    sourceRow: SheetRow,
    selectedText: string,
    selectedImageId: string,
    postTime: string,
    emailTo: string,
    emailCc: string,
    emailBcc: string,
    emailSubject: string,
    selectedImageUrlsJson = '',
  ): Promise<{ success: true; topicId: string }> {
    const sid = String(spreadsheetId || '').trim();
    const today = new Date().toISOString().slice(0, 10);
    const topicId = crypto.randomUUID();

    // Sheets is an optional mirror: only touch it when this tenant connected one.
    if (sid) {
      await sheets.ensurePipelineSheets(sid);
      await sheets.appendTopicRows(sid, [[sourceRow.topic, today, topicId]]);
    }

    const merged = mergePipelineVariantsWithSelection(
      sourceRow.variant1 || '',
      sourceRow.variant2 || '',
      sourceRow.variant3 || '',
      sourceRow.variant4 || '',
      sourceRow.imageLink1 || '',
      sourceRow.imageLink2 || '',
      sourceRow.imageLink3 || '',
      sourceRow.imageLink4 || '',
      selectedText,
      selectedImageId,
      selectedImageUrlsJson,
    );

    const newRow: SheetRow = {
      rowIndex: 0,
      sourceSheet: 'Draft',
      topic: sourceRow.topic,
      date: today,
      topicId,
      status: 'Drafted',
      variant1: merged.variant1,
      variant2: merged.variant2,
      variant3: merged.variant3,
      variant4: merged.variant4,
      imageLink1: merged.imageLink1,
      imageLink2: merged.imageLink2,
      imageLink3: merged.imageLink3,
      imageLink4: merged.imageLink4,
      selectedText,
      selectedImageId,
      postTime,
      emailTo,
      emailCc,
      emailBcc,
      emailSubject,
      topicGenerationRules: sourceRow.topicGenerationRules || '',
      selectedImageUrlsJson,
      generationTemplateId: sourceRow.generationTemplateId || '',
      publishedAt: undefined,
      topicDeliveryChannel: sourceRow.topicDeliveryChannel || '',
      topicGenerationModel: sourceRow.topicGenerationModel || '',
    };

    await this.ensureWorkspace(spreadsheetId);
    await this.upsertFull(spreadsheetId, newRow);
    return { success: true, topicId };
  }

  async markRowPublished(spreadsheetId: string, row: SheetRow): Promise<{ success: true }> {
    const next: SheetRow = {
      ...row,
      status: 'Published',
      publishedAt: new Date().toISOString(),
    };
    await this.upsertFull(spreadsheetId, next);
    return { success: true };
  }

  async bulkImportCampaign(
    sheets: SheetsGateway,
    spreadsheetId: string,
    posts: BulkCampaignSheetPostInput[],
  ): Promise<{ success: true; imported: number }> {
    if (posts.length === 0) {
      throw new Error('At least one post is required.');
    }

    const sid = String(spreadsheetId || '').trim();
    if (sid) {
      await sheets.ensurePipelineSheets(sid);
    }
    const merged = await this.listRows(sheets, sid);
    const existingTopicIds = new Set(merged.map((r) => String(r.topicId || '').trim()).filter(Boolean));
    const existingTopicDate = new Set(merged.map((r) => buildTopicKey(r.topic, r.date)));

    const conflicts: string[] = [];
    const seenImportIds = new Set<string>();
    for (const p of posts) {
      const tid = String(p.topicId || '').trim();
      if (seenImportIds.has(tid)) {
        conflicts.push(`duplicate topicId in import: ${tid}`);
      }
      seenImportIds.add(tid);
      if (existingTopicIds.has(tid)) {
        conflicts.push(`topicId ${tid}`);
      }
      const k = buildTopicKey(p.topic, p.date);
      if (existingTopicDate.has(k)) {
        conflicts.push(`${p.topic} (${p.date})`);
      }
    }
    if (conflicts.length > 0) {
      const sample = [...new Set(conflicts)].slice(0, 8).join('; ');
      const more = conflicts.length > 8 ? ` …and ${conflicts.length - 8} more` : '';
      throw new Error(`Import conflicts: ${sample}${more}.`);
    }

    if (sid) {
      const topicsValues = posts.map((p) => [p.topic, p.date, p.topicId]);
      await sheets.appendTopicRows(sid, topicsValues);
    }

    await this.ensureWorkspace(spreadsheetId);
    const stmts: D1PreparedStatement[] = [];
    for (const p of posts) {
      const row: SheetRow = {
        rowIndex: 0,
        sourceSheet: 'Draft',
        topicId: p.topicId,
        topic: p.topic,
        date: p.date,
        status: p.status || 'Drafted',
        variant1: p.variant1,
        variant2: p.variant2,
        variant3: p.variant3,
        variant4: p.variant4,
        imageLink1: p.selectedImageId || '',
        imageLink2: '',
        imageLink3: '',
        imageLink4: '',
        selectedText: p.selectedText,
        selectedImageId: p.selectedImageId,
        selectedImageUrlsJson: p.selectedImageUrlsJson,
        postTime: p.postTime,
        emailTo: '',
        emailCc: '',
        emailBcc: '',
        emailSubject: '',
        topicGenerationRules: p.topicGenerationRules,
        generationTemplateId: p.generationTemplateId,
        topicDeliveryChannel: '',
        topicGenerationModel: '',
      };
      stmts.push(pipelineUpsertStatement(this.db, this.userId, spreadsheetId, row));
    }

    for (let i = 0; i < stmts.length; i += 100) {
      await this.db.batch(stmts.slice(i, i + 100));
    }

    return { success: true, imported: posts.length };
  }

  async updateContentReview(
    _spreadsheetId: string,
    topicId: string,
    fingerprint: string,
    reviewedAt: string,
    json: string,
  ): Promise<void> {
    const tid = String(topicId || '').trim();
    if (!tid) return;
    await this.db
      .prepare(
        `UPDATE pipeline_state
         SET content_review_fingerprint = ?1, content_review_at = ?2, content_review_json = ?3, updated_at = datetime('now')
         WHERE user_id = ?4 AND topic_id = ?5`,
      )
      .bind(fingerprint, reviewedAt, json, this.userId, tid)
      .run();
  }

  async getRowsByUserId(userId?: string): Promise<SheetRow[]> {
    const uid = userId ?? this.userId;
    const { results } = await this.db
      .prepare(`SELECT * FROM pipeline_state WHERE user_id = ?1 ORDER BY date ASC, topic ASC`)
      .bind(uid)
      .all<PipelineStateDbRow>();
    return (results ?? []).map((row) => this.dbRowToSheetRow(row));
  }

  async addTopicToD1(topic: string, date: string, topicId: string, spreadsheetIdForRow = ''): Promise<SheetRow> {
    const topicKey = buildTopicKey(topic, date);
    const sid = String(spreadsheetIdForRow || '').trim();
    await this.db
      .prepare(INSERT_PIPELINE_ROW_SQL)
      .bind(
        this.userId, sid, topicId, topicKey, topic, date, 'Pending',
        '', '', '', '',
        '', '', '', '',
        '', '', '',
        '', '', '', '', '',
        '', '', null,
        '', '',
        '', null, '',
        '', '', '', '',
        '', '',
      )
      .run();
    return {
      rowIndex: 0,
      sourceSheet: 'Topics' as SheetRow['sourceSheet'],
      topicId,
      topic,
      date,
      status: 'Pending',
      variant1: '', variant2: '', variant3: '', variant4: '',
      imageLink1: '', imageLink2: '', imageLink3: '', imageLink4: '',
      selectedText: '', selectedImageId: '', selectedImageUrlsJson: '',
      postTime: '',
      emailTo: '', emailCc: '', emailBcc: '', emailSubject: '',
      topicGenerationRules: '', generationTemplateId: '',
      topicDeliveryChannel: '', topicGenerationModel: '',
    };
  }

  // ---- D1 post templates (tenants without a connected sheet) -----------------------------------

  async listPostTemplatesD1(): Promise<PostTemplate[]> {
    const { results } = await this.db
      .prepare(`SELECT id, name, rules FROM post_templates WHERE user_id = ?1 ORDER BY created_at ASC, name ASC`)
      .bind(this.userId)
      .all<{ id: string; name: string; rules: string }>();
    return (results ?? []).map((r) => ({ id: r.id, name: r.name, rules: r.rules ?? '' }));
  }

  async getPostTemplateRulesByIdD1(templateId: string): Promise<string | null> {
    const id = String(templateId || '').trim();
    if (!id) return null;
    const row = await this.db
      .prepare(`SELECT rules FROM post_templates WHERE user_id = ?1 AND id = ?2`)
      .bind(this.userId, id)
      .first<{ rules: string }>();
    return row ? String(row.rules ?? '') : null;
  }

  async createPostTemplateD1(name: string, rules: string): Promise<PostTemplate> {
    const trimmedName = String(name || '').trim();
    if (!trimmedName) {
      throw new Error('Template name is required.');
    }
    const id = crypto.randomUUID();
    await this.db
      .prepare(`INSERT INTO post_templates (user_id, id, name, rules) VALUES (?1, ?2, ?3, ?4)`)
      .bind(this.userId, id, trimmedName, String(rules || ''))
      .run();
    return { id, name: trimmedName, rules: String(rules || '') };
  }

  async updatePostTemplateD1(templateId: string, name: string, rules: string): Promise<PostTemplate> {
    const id = String(templateId || '').trim();
    const trimmedName = String(name || '').trim();
    if (!id) throw new Error('Template id is required.');
    if (!trimmedName) throw new Error('Template name is required.');
    const res = await this.db
      .prepare(`UPDATE post_templates SET name = ?3, rules = ?4, updated_at = datetime('now') WHERE user_id = ?1 AND id = ?2`)
      .bind(this.userId, id, trimmedName, String(rules || ''))
      .run();
    if (Number(res.meta?.changes ?? 0) === 0) {
      throw new Error('Template not found.');
    }
    return { id, name: trimmedName, rules: String(rules || '') };
  }

  async deletePostTemplateD1(templateId: string): Promise<{ success: true }> {
    const id = String(templateId || '').trim();
    if (!id) throw new Error('Template id is required.');
    await this.db.prepare(`DELETE FROM post_templates WHERE user_id = ?1 AND id = ?2`).bind(this.userId, id).run();
    return { success: true };
  }
}
