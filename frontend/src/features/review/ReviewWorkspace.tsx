import { useLayoutEffect, useRef, useState } from 'react';
import { type DraftPreviewSelection, type SheetRow } from '../../services/sheets';
import type { LlmRef, NewsResearchStored, NewsProviderKeys } from '../../services/configService';
import { type PendingScheduledPublish } from '@/features/scheduled-publish';
import {
  type ContentReviewReport,
  type CarouselPlanResult,
  type GenerationRequest,
  type NewsResearchHistoryItem,
  type NewsResearchSearchPayload,
  type NewsResearchSearchResult,
  type NewsResearchSnapshotDetail,
  type PostTemplate,
  type QuickChangePreviewResult,
  type VariantsPreviewResponse,
} from '../../services/backendApi';
import { type ChannelId } from '../../integrations/channels';
import type { ReviewFlag } from './context/types';
import { ReviewFlowProvider } from './context/ReviewFlowContext';
import { useReviewFlow } from './context/useReviewFlow';
import { ReviewHeader } from './components/ReviewHeader';
import { ReviewDialogs } from './components/ReviewDialogs';
import { VariantSelectionScreen } from '../variant/screens/VariantSelectionScreen';
import { EditorScreen } from '../review-editor/screens/EditorScreen';

export type ReviewRoutedNavigation = {
  screen: 'variants' | 'editor';
  editorVariantSlot: number;
  onNavigateToTopics: () => void;
  onNavigateToVariants: () => void;
  onNavigateToEditor: (variantSlot: number, options?: { openMedia?: boolean }) => void;
};

export interface ReviewWorkspaceProps {
  row: SheetRow;
  deliveryChannel: ChannelId;
  /** Shown on the feed preview card (e.g. derived from the signed-in user’s email). */
  previewAuthorName?: string;
  globalGenerationRules: string;
  googleModel: string;
  generationLlm?: LlmRef;
  onApprove: (selectedText: string, selectedImageId: string, postTime: string, emailTo?: string, emailCc?: string, emailBcc?: string, emailSubject?: string, selectedImageUrlsJson?: string) => Promise<void>;
  onPublishNow: (selectedText: string, selectedImageId: string, postTime: string, emailTo?: string, emailCc?: string, emailBcc?: string, emailSubject?: string, selectedImageUrlsJson?: string, altTexts?: string[]) => Promise<void>;
  onSaveEmailFields: (emailTo: string, emailCc: string, emailBcc: string, emailSubject: string) => Promise<void>;
  globalEmailDefaults?: { emailTo: string; emailCc: string; emailBcc: string; emailSubject: string };
  /** Resolves null (never rejects) when generation failed and the failure was already shown. */
  onGenerateQuickChange: (request: GenerationRequest) => Promise<QuickChangePreviewResult | null>;
  onGenerateVariants: (request: GenerationRequest) => Promise<VariantsPreviewResponse | null>;
  onSaveVariants: (row: SheetRow, variants: string[], previewSelection?: DraftPreviewSelection) => Promise<SheetRow>;
  onFetchMoreImages: (searchQuery?: string) => Promise<string[]>;
  onPromoteRemoteImage: (sourceUrl: string) => Promise<string>;
  onUploadImage: (file: File) => Promise<string>;
  onDownloadImage: (imageUrl: string, fileName: string) => Promise<void>;
  onCancel: () => void;
  isAdmin: boolean;
  onSaveTopicGenerationRules: (row: SheetRow, topicRules: string) => Promise<SheetRow>;
  loadPostTemplates: () => Promise<PostTemplate[]>;
  onSaveGenerationTemplateId: (row: SheetRow, generationTemplateId: string) => Promise<SheetRow>;
  /** URL-driven flow: variants page vs editor page. */
  routed?: ReviewRoutedNavigation;
  /** Set when opening `/topics/.../editor/N?media=1`. */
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
  ) => Promise<ContentReviewReport | null>;
  onAfterContentReview?: () => Promise<void>;
  /** Optional content-review state for this draft; shown next to the Approve action when present. */
  reviewFlag?: ReviewFlag | null;
  /** Optional: enables the "channel connected" readiness check. */
  isChannelConnected?: (channel: ChannelId) => boolean;
  /** Optional: persist a new delivery channel for the topic when the segmented control changes. */
  onChangeDeliveryChannel?: (channel: ChannelId) => void | Promise<void>;
  onGenerateCarouselPlans?: (request: GenerationRequest) => Promise<CarouselPlanResult[]>;
  onSaveCarouselPlans?: (plans: CarouselPlanResult[]) => Promise<void>;
}

/**
 * Keeps the workspace exactly one viewport tall below the app chrome so the footer
 * (Check content / Save draft / Publish) never falls below the fold. The chrome height varies
 * (taller on mobile), so measure everything stacked above the section instead of hard-coding it.
 */
function useViewportFitHeight() {
  const ref = useRef<HTMLElement | null>(null);
  const [top, setTop] = useState<number | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const measure = () => {
      const next = Math.round(el.getBoundingClientRect().top + window.scrollY);
      setTop((prev) => (prev === next ? prev : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    let node: HTMLElement | null = el;
    while (node && node !== document.body) {
      if (node.previousElementSibling) observer.observe(node.previousElementSibling);
      node = node.parentElement;
    }
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  return { ref, style: top === null ? undefined : { height: `calc(100dvh - ${top}px)`, maxHeight: `calc(100dvh - ${top}px)` } };
}

function ReviewWorkspaceLayout() {
  const { showPickPhase, showEditorLayout } = useReviewFlow();
  const { ref, style } = useViewportFitHeight();

  return (
    <>
      <section
        ref={ref}
        style={style}
        aria-labelledby="review-workspace-title"
        aria-describedby="review-workspace-desc"
        className="flex min-h-0 h-[calc(100dvh-var(--workspace-header-h,4.75rem))] max-h-[calc(100dvh-var(--workspace-header-h,4.75rem))] min-w-0 w-full flex-1 flex-col self-stretch outline-none focus-visible:ring-2 focus-visible:ring-primary/50 focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
      >
        <div className="flex min-h-0 h-full min-w-0 w-full flex-1 flex-col overflow-hidden">
          <p id="review-workspace-desc" className="sr-only">
            Pick a variant, edit it, approve it, then publish.
          </p>

          <ReviewHeader />

          {showPickPhase && <VariantSelectionScreen />}
          {showEditorLayout && <EditorScreen />}
        </div>
      </section>

      <ReviewDialogs />
    </>
  );
}

export function ReviewWorkspace(props: ReviewWorkspaceProps) {
  return (
    <ReviewFlowProvider {...props}>
      <ReviewWorkspaceLayout />
    </ReviewFlowProvider>
  );
}
