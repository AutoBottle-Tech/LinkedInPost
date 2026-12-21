export type ManagedSheetName = 'Topics' | 'Draft' | 'Post';

export interface SheetRow {
  /**
   * 1-based row in the Google Sheet tab named by `sourceSheet`. `0` is the deliberate "no sheet row" sentinel for
   * D1-only rows (tenants without a connected Sheet, and the D1 fallback when Sheets is unreachable): there is no
   * sheet row to point at, and a fabricated index would be trusted as real by `SheetsGateway.deleteRow` and by
   * linkedin_bot.py (`topicRowIndex > 0` short-circuits its Topics lookup). Consumers must treat 0 as unknown.
   */
  rowIndex: number;
  sourceSheet: ManagedSheetName;
  /** Row in the Topics tab; `0`/undefined for D1-only rows (see `rowIndex`). */
  topicRowIndex?: number;
  /** Stable UUID assigned at topic creation time. Used as GCS image path prefix, routes, and D1 primary key. */
  topicId: string;
  topic: string;
  date: string;
  status: string;
  variant1: string;
  variant2: string;
  variant3: string;
  variant4: string;
  imageLink1: string;
  imageLink2: string;
  imageLink3: string;
  imageLink4: string;
  selectedText: string;
  selectedImageId: string;
  /** Column T — JSON array of all selected image URLs when more than one; empty when single image (legacy: column M only). */
  selectedImageUrlsJson?: string;
  postTime: string;
  emailTo?: string;
  emailCc?: string;
  emailBcc?: string;
  emailSubject?: string;
  /** Column S — when non-empty, replaces workspace global generation rules for this topic. */
  topicGenerationRules?: string;
  /** Column U — optional PostTemplates sheet row id; used when column S is empty. */
  generationTemplateId?: string;
  /** Set when status is Published (D1); ISO timestamp. */
  publishedAt?: string;
  /** Column W — optional delivery channel override (linkedin, telegram, …); empty uses workspace default. */
  topicDeliveryChannel?: string;
  /**
   * Column X — optional generation model override. Plain model id (Gemini) or JSON `{"provider":"grok"|"gemini","model":"..."}` when multi-provider.
   */
  topicGenerationModel?: string;
  /** Content review fingerprint (hash of inputs). Empty when not yet reviewed. */
  contentReviewFingerprint?: string;
  /** ISO timestamp of last content review run. */
  contentReviewAt?: string;
  /** JSON blob: full content review report. */
  contentReviewJson?: string;
  /** Generation run ID from the generation worker. */
  generationRunId?: string;
  /** Primary pattern ID selected by the generation worker. */
  patternId?: string;
  /** Human-readable pattern name. */
  patternName?: string;
  /** Rationale for pattern selection. */
  patternRationale?: string;
  /** JSON array of CarouselPlanEntry (generation-worker carousel planner output). Empty when none. */
  carouselPlansJson?: string;
  /** JSON array of alt-text strings aligned to the selected image URLs. Empty when none. */
  imageAltTextsJson?: string;
  /** Last publish failure message (set with status 'Failed'); empty otherwise. */
  publishError?: string;
}

export interface PostTemplate {
  id: string;
  name: string;
  rules: string;
}

export type GenerationScope = 'selection' | 'whole-post';

export interface TextSelectionRange {
  start: number;
  end: number;
  text: string;
}

export interface ResearchArticleRef {
  title: string;
  url: string;
  source: string;
  publishedAt?: string;
  snippet: string;
}

export interface GenerationRequestPayload {
  row: SheetRow;
  editorText: string;
  scope?: GenerationScope;
  selection?: TextSelectionRange | null;
  instruction?: string;
  googleModel?: string;
  /** Optional override; used when multi-provider LLM is enabled. */
  llm?: { provider?: string; model?: string };
  /** Optional news context from researcher (snippets + URLs). */
  researchArticles?: ResearchArticleRef[];
}

export interface QuickChangePreviewResult {
  scope: GenerationScope;
  model: string;
  /** Provider used for this preview (default gemini). */
  llmProvider?: 'gemini' | 'grok' | 'openrouter';
  selection: TextSelectionRange | null;
  replacementText: string;
  fullText: string;
}

export interface VariantPreviewResult {
  id: string;
  label: string;
  replacementText: string;
  fullText: string;
}

export interface VariantsPreviewResponse {
  scope: GenerationScope;
  model: string;
  llmProvider?: 'gemini' | 'grok' | 'openrouter';
  selection: TextSelectionRange | null;
  variants: VariantPreviewResult[];
}

export interface GeminiModelsResponse {
  models?: Array<{
    name?: string;
    supportedGenerationMethods?: string[];
  }>;
}

export interface GeminiGenerateResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        text?: string;
      }>;
    };
  }>;
  promptFeedback?: {
    blockReason?: string;
  };
}
