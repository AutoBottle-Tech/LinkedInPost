import { VariantCarousel } from '../components/VariantCarousel';
import { GenerationNotices } from '../components/VariantMeta';
import { useReviewFlow } from '../../review/context/useReviewFlow';
import { useGenerationMeta } from '../../../hooks/useGenerationMeta';

export function VariantSelectionScreen() {
  const { row, sheetVariants } = useReviewFlow();
  const generationMeta = useGenerationMeta(row?.topicId);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">
      <div className="mx-auto flex w-full max-w-[min(100%,38rem)] flex-1 flex-col sm:max-w-[44rem]">
        <GenerationNotices row={row} meta={generationMeta} firstVariantText={sheetVariants[0]?.text ?? ''} />
        <VariantCarousel />
      </div>
    </div>
  );
}
