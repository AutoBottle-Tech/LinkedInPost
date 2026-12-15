import { type ReactNode } from 'react';
import { type DraftPreviewSelection, type SheetRow } from '../../../services/sheets';
import {
  type CarouselPlanResult,
  type ContentReviewReport,
  type GenerationRequest,
  type GenerationScope,
  type NewsResearchHistoryItem,
  type NewsResearchSearchPayload,
  type NewsResearchSearchResult,
  type NewsResearchSnapshotDetail,
  type PostTemplate,
  type QuickChangePreviewResult,
  type ResearchArticleRef,
  type TextSelectionRange,
  type VariantsPreviewResponse,
} from '../../../services/backendApi';
import { type ImageAssetOption } from '../../../components/ImageAssetManager';
import { type ReviewRoutedNavigation } from '../ReviewWorkspace';
import { type ChannelId } from '../../../integrations/channels';
import { type PendingScheduledPublish } from '@/features/scheduled-publish';
import type { LlmRef, NewsResearchStored, NewsProviderKeys } from '../../../services/configService';
import { type ImageAltByUrl } from '../../../services/selectedImageUrls';
import { type SheetVariantForReview } from './utils';
import { type ChannelPublishResult } from '../../../services/publishChannels';

/** Result of a pre-publish hook (carousel auto-attach): the final image URLs and their alt text. */
export interface PrePublishResult {
  imageUrls: string[];
  altByUrl: Record<string, string>;
}

/**
 * Registered by the carousel provider. Runs before Publish / Approve / Schedule so unapplied slides are
 * rendered, uploaded and selected automatically. Rolls back itself and throws on failure; resolves null when nothing to do.
 */
export type PrePublishHook = (onProgress: (message: string) => void) => Promise<PrePublishResult | null>;

export interface CompareState {
  scope: GenerationScope;
  title: string;
  currentText: string;
  proposedText: string;
  resultingText: string;
  onConfirm: () => void;
}

/**
 * Editor-sensitive state that changes on every keystroke (editorText, selection, instruction)
 * and all generation state coupled to the editor. Kept in a separate context so components
 * that don't touch the editor (VariantCarousel, ReviewHeader, etc.) don't re-render on typing.
 */
export interface ReviewFlowEditorContextValue {
  // Editor state
  editorText: string;
  setEditorText: React.Dispatch<React.SetStateAction<string>>;
  editorBaselineText: string;
  setEditorBaselineText: React.Dispatch<React.SetStateAction<string>>;
  selection: TextSelectionRange | null;
  setSelection: React.Dispatch<React.SetStateAction<TextSelectionRange | null>>;
  scope: GenerationScope;
  setScope: React.Dispatch<React.SetStateAction<GenerationScope>>;
  instruction: string;
  setInstruction: React.Dispatch<React.SetStateAction<string>>;
  // Generation state
  generationLoading: 'quick-change' | 'variants' | null;
  quickChangePreview: QuickChangePreviewResult | null;
  setQuickChangePreview: React.Dispatch<React.SetStateAction<QuickChangePreviewResult | null>>;
  variantsPreview: VariantsPreviewResponse | null;
  setVariantsPreview: React.Dispatch<React.SetStateAction<VariantsPreviewResponse | null>>;
  previewVariantSaveByIndex: Record<number, 'idle' | 'saving' | 'saved' | 'error'>;
  previewVariantSaveErrors: Record<number, string>;
  compareState: CompareState | null;
  setCompareState: React.Dispatch<React.SetStateAction<CompareState | null>>;
  // Computed from editor state
  effectiveScope: GenerationScope;
  aiRefineBlocked: boolean;
  aiRefineBlockedReason: string;
  currentTargetText: string;
  editorDirty: boolean;
  // Editor-coupled actions
  applySheetVariantBase: (variant: SheetVariantForReview, variantIndex?: number) => void;
  handleGenerateQuickChange: () => Promise<void>;
  handleGenerateVariants: () => Promise<void>;
  openCompare: (title: string, proposedText: string, resultingText: string) => void;
  handleApplyQuickChange: () => void;
  handleApplyVariant: (index: number) => void;
  handleSavePreviewVariantAtIndex: (index: number) => Promise<void>;
  handleFormatting: (action: 'tighten-spacing' | 'bulletize' | 'emphasize') => void;
}

/**
 * Stable context — does NOT change on typing. Components like VariantCarousel, ReviewHeader,
 * and EditorVariantBar consume only this context and skip re-renders during editor input.
 */
export interface ReviewFlowContextValue {
  // Props
  row: SheetRow;
  deliveryChannel: ChannelId;
  previewAuthorName?: string;
  sharedRules: string;
  globalGenerationRules: string;
  isAdmin: boolean;
  googleModel: string;
  generationLlm?: LlmRef;
  routed?: ReviewRoutedNavigation;
  editorStartMediaPanel: boolean;
  onDownloadImage: (imageUrl: string, fileName: string) => Promise<void>;
  pendingScheduledPublish: PendingScheduledPublish | null;
  scheduledPublishCancelBusy: boolean;
  onCancelScheduledPublish: () => void | Promise<void>;
  newsResearch: NewsResearchStored;
  newsProviderKeys: NewsProviderKeys;
  onSearchNewsResearch?: (payload: NewsResearchSearchPayload) => Promise<NewsResearchSearchResult>;
  onListNewsResearchHistory?: () => Promise<NewsResearchHistoryItem[]>;
  onGetNewsResearchSnapshot?: (id: string) => Promise<NewsResearchSnapshotDetail>;
  /** AI slide planning for the carousel builder (resolves [] when the backend returns no plans). */
  onGenerateCarouselPlans?: (request: GenerationRequest) => Promise<CarouselPlanResult[]>;
  /** Persists carousel plans for this topic (debounced by the carousel provider). */
  onSaveCarouselPlans?: (plans: CarouselPlanResult[]) => Promise<void>;

  // State
  sheetRow: SheetRow;
  setSheetRow: React.Dispatch<React.SetStateAction<SheetRow>>;
  postTime: string;
  setPostTime: React.Dispatch<React.SetStateAction<string>>;
  selectedImageUrls: string[];
  setSelectedImageUrls: React.Dispatch<React.SetStateAction<string[]>>;
  /** Select an image (search hits keep their source URL until publish). */
  handleSelectImageOption: (option: ImageAssetOption) => void;
  /** Clear the selected attachment so the post has no image until one is chosen again. */
  handleClearSelectedImage: () => void;
  alternateImageOptions: ImageAssetOption[];
  uploadedImageOptions: ImageAssetOption[];
  pendingVariantIndex: number | null;
  setPendingVariantIndex: React.Dispatch<React.SetStateAction<number | null>>;
  openMediaAfterVariantConfirm: boolean;
  setOpenMediaAfterVariantConfirm: React.Dispatch<React.SetStateAction<boolean>>;
  pendingClose: boolean;
  setPendingClose: React.Dispatch<React.SetStateAction<boolean>>;
  pendingNavigateToVariants: boolean;
  setPendingNavigateToVariants: React.Dispatch<React.SetStateAction<boolean>>;
  submitting: boolean;
  activeWorkspacePanel: 'refine' | 'media' | 'rules' | 'email';
  setActiveWorkspacePanel: React.Dispatch<React.SetStateAction<'refine' | 'media' | 'rules' | 'email'>>;
  reviewPhase: 'pick-variant' | 'edit';
  setReviewPhase: React.Dispatch<React.SetStateAction<'pick-variant' | 'edit'>>;
  editorVariantIndex: number | null;
  setEditorVariantIndex: React.Dispatch<React.SetStateAction<number | null>>;
  topicExpanded: boolean;
  setTopicExpanded: React.Dispatch<React.SetStateAction<boolean>>;
  previewCollapsed: boolean;
  setPreviewCollapsed: React.Dispatch<React.SetStateAction<boolean>>;
  pickCarouselIndex: number;
  setPickCarouselIndex: React.Dispatch<React.SetStateAction<number>>;

  emailTo: string;
  setEmailTo: React.Dispatch<React.SetStateAction<string>>;
  emailCc: string;
  setEmailCc: React.Dispatch<React.SetStateAction<string>>;
  emailBcc: string;
  setEmailBcc: React.Dispatch<React.SetStateAction<string>>;
  emailSubject: string;
  setEmailSubject: React.Dispatch<React.SetStateAction<string>>;
  savingEmailFields: boolean;

  // Computed
  sheetVariants: SheetVariantForReview[];
  showPickPhase: boolean;
  showEditorLayout: boolean;
  topicTitleInWorkspaceChrome: boolean;
  topicIsLong: boolean;
  generatedImageOptions: ImageAssetOption[];
  imageOptions: ImageAssetOption[];
  hasUnsavedReviewState: boolean;
  previewReadyCount: number;

  // Refs
  topicHeadingRef: React.RefObject<HTMLHeadingElement | HTMLParagraphElement | null>;

  // Functions
  leaveToTopics: () => void;
  requestNavigateToVariants: () => void;
  handleFetchMoreImageOptions: (searchQuery?: string) => Promise<void>;
  /** Uploads and selects the image; resolves to the uploaded image URL. */
  handleUploadImageOption: (file: File) => Promise<string>;
  handleSaveDraft: () => Promise<void>;
  savingDraft: boolean;
  handleApprove: () => Promise<void>;
  handlePublishNow: () => Promise<void>;
  publishSubmitting: boolean;
  /** Short status while publishing ("Attaching slide 2 of 6", "Publishing to Telegram"); null when idle. */
  publishProgress: string | null;
  /** Channels this draft publishes to (always contains `deliveryChannel`, listed first). */
  deliveryChannels: ChannelId[];
  setDeliveryChannels: (channels: ChannelId[]) => void;
  /** Per-channel outcome of the last multi-channel publish (empty when none / single channel). */
  publishResults: ChannelPublishResult[];
  /** Retries only the channels that failed, reusing their idempotency keys. */
  handleRetryFailedChannels: () => Promise<void>;
  dismissPublishResults: () => void;
  /** The carousel provider registers its auto-attach here. */
  prePublishRef: React.MutableRefObject<PrePublishHook | null>;
  handleLoadSheetVariant: (index: number) => void;
  handleOpenMediaFromPickTile: (index: number) => void;
  changePickCarouselBy: (direction: -1 | 1) => void;
  handlePickCarouselKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => void;
  handleSaveTopicRules: (rules: string) => Promise<void>;
  savingTopicRules: boolean;
  postTemplates: PostTemplate[];
  handleSaveGenerationTemplateId: (templateId: string) => Promise<void>;
  savingGenerationTemplateId: boolean;
  handleSaveGenerationLlm: (llm: LlmRef) => Promise<void>;
  savingGenerationLlm: boolean;
  handleSaveEmailFields: () => Promise<void>;
  onCancel: () => void;
  researchContextArticles: ResearchArticleRef[];
  setResearchContextArticles: React.Dispatch<React.SetStateAction<ResearchArticleRef[]>>;
  /** Alt text per image URL (carousel slides) used for publish `altTexts`. */
  imageAltByUrl: ImageAltByUrl;
  setImageAltByUrl: React.Dispatch<React.SetStateAction<ImageAltByUrl>>;
  onRunContentReview?: (
    editorText: string,
    selectedImageUrls: string[],
    deliveryChannel: ChannelId,
  ) => Promise<ContentReviewReport>;
  onAfterContentReview?: () => Promise<void>;
  /** Optional: lets the workspace show a "channel connected" readiness item. */
  isChannelConnected?: (channel: ChannelId) => boolean;
  /** Optional: persist a new delivery channel for this topic (segmented control). */
  onChangeDeliveryChannel?: (channel: ChannelId) => void | Promise<void>;
  /** Channel shown in the live preview / counter (may differ from the delivery channel). */
  previewChannel: ChannelId;
  setPreviewChannel: (channel: ChannelId) => void;
  /** Timestamp (ms) of the last successful draft save in this session. */
  lastSavedAt: number | null;
}

export interface ReviewFlowProviderProps {
  children: ReactNode;
  row: SheetRow;
  deliveryChannel: ChannelId;
  previewAuthorName?: string;
  globalGenerationRules: string;
  isAdmin: boolean;
  googleModel: string;
  generationLlm?: LlmRef;
  onApprove: (selectedText: string, selectedImageId: string, postTime: string, emailTo?: string, emailCc?: string, emailBcc?: string, emailSubject?: string, selectedImageUrlsJson?: string) => Promise<void>;
  onPublishNow: (selectedText: string, selectedImageId: string, postTime: string, emailTo?: string, emailCc?: string, emailBcc?: string, emailSubject?: string, selectedImageUrlsJson?: string, altTexts?: string[]) => Promise<void>;
  onSaveEmailFields: (emailTo: string, emailCc: string, emailBcc: string, emailSubject: string) => Promise<void>;
  globalEmailDefaults?: { emailTo: string; emailCc: string; emailBcc: string; emailSubject: string };
  onGenerateQuickChange: (request: GenerationRequest) => Promise<QuickChangePreviewResult>;
  onGenerateVariants: (request: GenerationRequest) => Promise<VariantsPreviewResponse>;
  onSaveVariants: (row: SheetRow, variants: string[], previewSelection?: DraftPreviewSelection) => Promise<SheetRow>;
  onFetchMoreImages: (searchQuery?: string) => Promise<string[]>;
  /** Copy a remote image to workspace storage before approve/publish when the URL is not already hosted for delivery. */
  onPromoteRemoteImage: (sourceUrl: string) => Promise<string>;
  onUploadImage: (file: File) => Promise<string>;
  onDownloadImage: (imageUrl: string, fileName: string) => Promise<void>;
  onCancel: () => void;
  onSaveTopicGenerationRules: (row: SheetRow, topicRules: string) => Promise<SheetRow>;
  loadPostTemplates: () => Promise<PostTemplate[]>;
  onSaveGenerationTemplateId: (row: SheetRow, generationTemplateId: string) => Promise<SheetRow>;
  onSaveGenerationLlm?: (llm: LlmRef) => Promise<void>;
  routed?: ReviewRoutedNavigation;
  editorStartMediaPanel?: boolean;
  pendingScheduledPublish?: PendingScheduledPublish | null;
  scheduledPublishCancelBusy?: boolean;
  onCancelScheduledPublish?: () => void | Promise<void>;
  newsResearch?: NewsResearchStored;
  newsProviderKeys?: NewsProviderKeys;
  onSearchNewsResearch?: (payload: NewsResearchSearchPayload) => Promise<NewsResearchSearchResult>;
  onListNewsResearchHistory?: () => Promise<NewsResearchHistoryItem[]>;
  onGetNewsResearchSnapshot?: (id: string) => Promise<NewsResearchSnapshotDetail>;
  onRunContentReview?: (
    editorText: string,
    selectedImageUrls: string[],
    deliveryChannel: ChannelId,
  ) => Promise<ContentReviewReport>;
  onAfterContentReview?: () => Promise<void>;
  isChannelConnected?: (channel: ChannelId) => boolean;
  onChangeDeliveryChannel?: (channel: ChannelId) => void | Promise<void>;
  onGenerateCarouselPlans?: (request: GenerationRequest) => Promise<CarouselPlanResult[]>;
  onSaveCarouselPlans?: (plans: CarouselPlanResult[]) => Promise<void>;
}
