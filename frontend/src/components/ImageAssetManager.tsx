import { useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Download, ImageOff, ImagePlus, LoaderCircle, RefreshCw, Sparkles, Upload, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { normalizePreviewImageUrl } from '../services/imageUrls';
import { getMaxImagesForChannel, moveSelectedUrl } from '../services/selectedImageUrls';
import { useAlert } from './useAlert';
import { Input } from './ui/input';
import { Button } from '@/components/ui/button';

export interface ImageAssetOption {
  id: string;
  imageUrl: string;
  label: string;
  kind: 'generated' | 'alternate' | 'upload';
  originalIndex?: number;
  /** @deprecated Search hits no longer use a pending-upload step; kept for typing compatibility. */
  pendingCloudUpload?: boolean;
}

interface Props {
  topic: string;
  images: ImageAssetOption[];
  /** Selected image URLs in post order (first is primary for captions / sheet column M). */
  selectedImageUrls: string[];
  onSelectImage: (option: ImageAssetOption) => void | Promise<void>;
  onFetchMoreImages: (searchQuery?: string) => Promise<void>;
  onUploadImage: (file: File) => Promise<unknown>;
  /** Optional: creates an AI image for the topic. Enables the Generate action in the empty state. */
  onGenerateImage?: () => void | Promise<void>;
  onDownloadImage: (imageUrl: string, fileName: string) => Promise<void>;
  /** When set, selected cards show a control to detach the image from the post. */
  onClearSelectedImage?: () => void;
  /** Setter for the ordered selected URLs; enables the Slides strip (reorder / remove). */
  onReorderSelected?: (urls: string[]) => void;
  /** Target channel; drives the image limit (Instagram carousel = 10). */
  channel?: string;
  /** Narrow sidebar: horizontal image carousel, contained thumbnails, stacked actions. */
  compact?: boolean;
}

function buildDownloadName(topic: string, option: ImageAssetOption): string {
  const baseTopic = topic
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'linkedin-post';
  const suffix = option.kind === 'upload'
    ? option.label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'upload'
    : option.kind;
  return `${baseTopic}-${suffix}.jpg`;
}

const CHANNEL_LABELS: Record<string, string> = {
  linkedin: 'LinkedIn',
  instagram: 'Instagram',
  telegram: 'Telegram',
  whatsapp: 'WhatsApp',
  gmail: 'email',
};

/** Thumbnail that swaps the browser broken-image icon for a readable fallback. */
function SafeImage({ src, alt, className, onRemove, onFailed }: { src: string; alt: string; className?: string; onRemove?: () => void; onFailed?: () => void }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <div role="img" aria-label={`${alt} (unavailable)`} className="flex w-full flex-col items-center justify-center gap-1 px-2 py-3 text-center text-muted">
        <ImageOff className="h-5 w-5" aria-hidden />
        <span className="text-xs font-medium">Image unavailable</span>
        {onRemove ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 text-xs text-destructive"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onRemove();
            }}
          >
            Remove
          </Button>
        ) : null}
      </div>
    );
  }
  return <img src={src} alt={alt} referrerPolicy="no-referrer" className={className} onError={() => {
    setFailed(true);
    onFailed?.();
  }} />;
}

function getOptionBadgeLabel(option: ImageAssetOption): string | null {
  if (option.kind === 'upload') return 'Uploaded';
  if (option.kind === 'alternate') return 'Search';
  return null;
}

export function ImageAssetManager({
  topic,
  images,
  selectedImageUrls,
  onSelectImage,
  onFetchMoreImages,
  onUploadImage,
  onGenerateImage,
  onDownloadImage,
  onClearSelectedImage,
  onReorderSelected,
  channel = 'linkedin',
  compact = false,
}: Props) {
  const maxImages = getMaxImagesForChannel(channel);
  const channelLabel = CHANNEL_LABELS[channel.toLowerCase()] ?? 'this channel';
  const selectedCount = selectedImageUrls.length;
  const overLimit = selectedCount > maxImages;
  const atLimit = selectedCount === maxImages;
  const [searched, setSearched] = useState(false);
  const [failedIds, setFailedIds] = useState<Set<string>>(() => new Set());
  const { showAlert } = useAlert();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [fetching, setFetching] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [downloadingId, setDownloadingId] = useState('');
  const [generating, setGenerating] = useState(false);
  const generateInFlight = useRef(false);
  const [imageSearchQuery, setImageSearchQuery] = useState('');

  const handleGenerate = async () => {
    if (!onGenerateImage || generateInFlight.current) return;
    generateInFlight.current = true;
    setGenerating(true);
    try {
      await onGenerateImage();
    } catch (error) {
      console.error(error);
      void showAlert({ title: 'Error', description: error instanceof Error ? error.message : 'Failed to generate an image.' });
    } finally {
      generateInFlight.current = false;
      setGenerating(false);
    }
  };

  const handleFetchMore = async () => {
    setFetching(true);
    setSearched(true);
    try {
      const q = imageSearchQuery.trim();
      await onFetchMoreImages(q || undefined);
    } catch (error) {
      console.error(error);
      void showAlert({ title: 'Error', description: error instanceof Error ? error.message : 'Failed to fetch alternate images.' });
    } finally {
      setFetching(false);
    }
  };

  const handleFileSelection = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';

    if (!file) {
      return;
    }

    if (!file.type.toLowerCase().startsWith('image/')) {
      void showAlert({ title: 'Notice', description: 'Choose an image file to upload.' });
      return;
    }

    setUploading(true);
    try {
      await onUploadImage(file);
    } catch (error) {
      console.error(error);
      void showAlert({ title: 'Error', description: error instanceof Error ? error.message : 'Failed to upload the image.' });
    } finally {
      setUploading(false);
    }
  };

  const handleDownload = async (option: ImageAssetOption) => {
    setDownloadingId(option.id);
    try {
      await onDownloadImage(option.imageUrl, buildDownloadName(topic, option));
    } catch (error) {
      console.error(error);
      void showAlert({ title: 'Error', description: error instanceof Error ? error.message : 'Failed to download the image.' });
    } finally {
      setDownloadingId('');
    }
  };

  return (
    <div>
      <div className={compact ? 'space-y-3' : 'flex flex-wrap items-start justify-between gap-4'}>
        <div className="min-w-0">
          <h4 className="font-heading text-sm font-semibold text-ink">Choose images</h4>
          <p
            className="mt-1 truncate text-sm text-muted"
            title={`Tap images to add or remove them. Order follows selection; the first is primary (used where only one image is allowed). Search previews are copied to workspace storage on approve or publish; uploads are saved immediately. Up to ${maxImages} for ${channelLabel}.`}
          >
            Tap to select. First is primary.
          </p>
          <p
            className={`mt-1 text-xs font-medium tabular-nums ${
              overLimit ? 'text-destructive' : atLimit ? 'text-amber-600' : 'text-muted'
            }`}
            role={overLimit ? 'alert' : undefined}
          >
            {selectedCount}/{maxImages} slides for {channelLabel}
            {overLimit ? ` - remove ${selectedCount - maxImages} to publish` : atLimit ? ' - limit reached' : ''}
          </p>
        </div>

        <div className={compact ? 'flex flex-col gap-2' : 'flex flex-wrap gap-2'}>
          <Input
            value={imageSearchQuery}
            onChange={(e) => setImageSearchQuery(e.target.value)}
            placeholder={topic ? `Search: ${topic}` : 'Search images'}
            aria-label="Image search"
            disabled={fetching || uploading}
            className="h-10 rounded-xl border-border bg-canvas text-sm"
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !fetching && !uploading) {
                e.preventDefault();
                void handleFetchMore();
              }
            }}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="md"
              onClick={() => void handleFetchMore()}
              disabled={fetching || uploading}
              className="gap-2 rounded-xl"
            >
              {fetching ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
              {fetching ? 'Searching…' : 'Search images'}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="md"
              onClick={() => inputRef.current?.click()}
              disabled={uploading || fetching}
              className="gap-2 rounded-xl"
            >
              {uploading ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
              {uploading ? 'Uploading...' : 'Upload image'}
            </Button>
          </div>
          <Input
            ref={inputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={handleFileSelection}
          />
        </div>
      </div>

      {selectedCount > 0 ? (
        <div className="mt-4" aria-label="Slides">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink/60">Slides</p>
          <ol className="flex gap-2 overflow-x-auto pb-2 [scrollbar-width:thin]">
            {selectedImageUrls.map((url, i) => {
              const removeAt = () => {
                if (onReorderSelected) onReorderSelected(selectedImageUrls.filter((_, j) => j !== i));
                else {
                  const opt = images.find((o) => o.imageUrl === url);
                  if (opt) void onSelectImage(opt);
                }
              };
              const overflow = i >= maxImages;
              return (
                <li
                  key={url}
                  className={`w-24 shrink-0 overflow-hidden rounded-xl border bg-surface ${overflow ? 'border-destructive' : 'border-border'}`}
                >
                  <div className="relative flex h-20 items-center justify-center bg-surface-muted">
                    <SafeImage
                      src={normalizePreviewImageUrl(url)}
                      alt={`Slide ${i + 1}`}
                      className="max-h-full max-w-full object-contain"
                      onRemove={removeAt}
                    />
                    <span className="absolute left-1 top-1 rounded-full bg-ink/80 px-1.5 text-[10px] font-semibold text-primary-fg">
                      {i === 0 ? 'Primary' : i + 1}
                    </span>
                  </div>
                  <div className="flex items-center justify-between px-0.5 py-0.5">
                    {onReorderSelected ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        className="size-6 min-h-0 min-w-0"
                        aria-label={`Move slide ${i + 1} left`}
                        title="Move left"
                        disabled={i === 0}
                        onClick={() => onReorderSelected(moveSelectedUrl(selectedImageUrls, i, i - 1))}
                      >
                        <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className="size-6 min-h-0 min-w-0 text-muted hover:text-destructive"
                      aria-label={`Remove slide ${i + 1}`}
                      title="Remove"
                      onClick={removeAt}
                    >
                      <X className="h-3.5 w-3.5" aria-hidden />
                    </Button>
                    {onReorderSelected ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        className="size-6 min-h-0 min-w-0"
                        aria-label={`Move slide ${i + 1} right`}
                        title="Move right"
                        disabled={i === selectedImageUrls.length - 1}
                        onClick={() => onReorderSelected(moveSelectedUrl(selectedImageUrls, i, i + 1))}
                      >
                        <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                      </Button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      ) : null}

      {fetching && images.length === 0 ? (
        <div className="mt-4 grid grid-cols-2 gap-3" aria-busy="true" aria-label="Loading images">
          {[0, 1, 2, 3].map((n) => (
            <div key={n} className="aspect-[4/3] animate-pulse rounded-2xl bg-surface-muted" />
          ))}
        </div>
      ) : images.length === 0 ? (
        <div className="mt-4 rounded-3xl border border-dashed border-border bg-canvas px-5 py-8 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-border bg-surface text-muted shadow-sm">
            <ImagePlus className="h-6 w-6" />
          </div>
          <p className="mt-4 text-sm font-semibold text-ink">{searched ? 'No results, try different keywords' : 'Add an image to your post'}</p>
          <p className="mt-2 text-sm leading-6 text-muted">
            {searched
              ? 'Try a broader search term, or use one of the other options.'
              : `Posts with an image get noticed more. Pick one way to add up to ${maxImages} for ${channelLabel}.`}
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2" role="group" aria-label="Add an image">
            {onGenerateImage ? (
              <Button
                type="button"
                variant="primary"
                size="md"
                className="gap-2 rounded-xl"
                onClick={() => void handleGenerate()}
                disabled={generating || fetching || uploading}
              >
                {generating ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> : <Sparkles className="h-4 w-4" aria-hidden />}
                {generating ? 'Generating…' : 'Generate'}
              </Button>
            ) : null}
            <Button
              type="button"
              variant="secondary"
              size="md"
              className="gap-2 rounded-xl"
              onClick={() => inputRef.current?.click()}
              disabled={uploading || fetching || generating}
            >
              {uploading ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> : <Upload className="h-4 w-4" aria-hidden />}
              {uploading ? 'Uploading…' : 'Upload'}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="md"
              className="gap-2 rounded-xl"
              onClick={() => void handleFetchMore()}
              disabled={fetching || uploading || generating}
            >
              {fetching ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> : <ImagePlus className="h-4 w-4" aria-hidden />}
              {fetching ? 'Searching…' : 'From library'}
            </Button>
          </div>
        </div>
      ) : (
        <div className="mt-4">
          <p className="mb-2 text-xs text-muted" aria-live="polite">
            {images.length} {images.length === 1 ? 'result' : 'results'}
            {compact && images.length > 1 ? ' - scroll sideways to compare' : ''}
          </p>
          <div
            role="list"
            aria-label="Image options"
            className={
              compact
                ? 'flex snap-x snap-mandatory gap-3 overflow-x-auto overscroll-x-contain pb-2 pt-1 [scrollbar-width:thin]'
                : 'grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3'
            }
          >
            {images.map((option) => {
            const orderIndex = selectedImageUrls.indexOf(option.imageUrl);
            const isSelected = orderIndex >= 0;
            const resolvedImageUrl = normalizePreviewImageUrl(option.imageUrl);
            const badgeLabel = getOptionBadgeLabel(option);
            const removeOption = () => {
              if (selectedImageUrls.length === 1 && onClearSelectedImage) onClearSelectedImage();
              else void onSelectImage(option);
            };

            return (
              <div
                key={option.id}
                role="listitem"
                className={`overflow-hidden rounded-3xl border bg-surface transition-colors ${
                  compact ? 'w-72 max-w-[min(280px,calc(100%-0.5rem))] shrink-0 snap-center' : ''
                } ${
                  isSelected
                    ? 'border-primary shadow-lg ring-2 ring-primary/15'
                    : 'border-border shadow-card hover:border-border-strong hover:shadow-lift'
                }`}
              >
                <div className="relative">
                  <Button
                    type="button"
                    variant="ghost"
                    size="inline"
                    onClick={() => void onSelectImage(option)}
                    className="block w-full rounded-none text-left hover:bg-transparent"
                  >
                    <div
                      className={`relative overflow-hidden bg-surface-muted ${
                        compact
                          ? 'flex min-h-[7rem] max-h-52 items-center justify-center px-2 py-3'
                          : 'flex aspect-[4/3] items-center justify-center px-2 py-2'
                      }`}
                    >
                      <SafeImage
                        src={resolvedImageUrl}
                        alt={option.label}
                        className={
                          compact
                            ? 'mx-auto max-h-48 max-w-full h-auto w-auto object-contain object-center'
                            : 'mx-auto max-h-full max-w-full h-auto w-auto object-contain object-center'
                        }
                        onFailed={() => setFailedIds((prev) => (prev.has(option.id) ? prev : new Set(prev).add(option.id)))}
                      />
                      {badgeLabel ? (
                        <Badge
                          variant="neutral"
                          size="sm"
                          className="absolute left-3 top-3 border-white/35 bg-ink/88 text-primary-fg shadow-md backdrop-blur-sm normal-case"
                        >
                          {badgeLabel}
                        </Badge>
                      ) : null}
                      {isSelected ? (
                        <Badge variant="primary" size="sm" className="absolute bottom-3 left-3 shadow-md normal-case">
                          {orderIndex === 0 ? 'Primary' : `#${orderIndex + 1}`}
                        </Badge>
                      ) : null}
                    </div>
                  </Button>
                  {isSelected && failedIds.has(option.id) ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="absolute bottom-2 right-2 z-20 h-7 bg-white/95 text-xs text-destructive shadow-sm"
                      onClick={removeOption}
                    >
                      Remove
                    </Button>
                  ) : null}
                  {isSelected ? (
                    <Button
                      type="button"
                      variant="secondary"
                      size="icon-lg"
                      className="absolute right-2 top-2 z-20 size-9 shrink-0 rounded-full border border-border bg-white/95 text-muted shadow-md backdrop-blur-sm hover:bg-white hover:text-destructive"
                      aria-label={
                        selectedImageUrls.length === 1
                          ? 'Remove image from post'
                          : orderIndex === 0
                            ? 'Remove primary image from selection'
                            : 'Remove this image from selection'
                      }
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (selectedImageUrls.length === 1 && onClearSelectedImage) {
                          onClearSelectedImage();
                          return;
                        }
                        void onSelectImage(option);
                      }}
                    >
                      <X className="h-4 w-4" strokeWidth={2.25} />
                    </Button>
                  ) : null}
                </div>

                <div className="flex items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-ink">{option.label}</p>
                    <p className="mt-1 text-xs leading-5 text-muted">
                      {isSelected ? `Slide ${orderIndex + 1}` : 'Tap to add'}
                    </p>
                  </div>

                  <Button
                    type="button"
                    variant="secondary"
                    size="icon-lg"
                    onClick={() => void handleDownload(option)}
                    disabled={downloadingId === option.id}
                    className="size-10 shrink-0 rounded-full border-border bg-canvas text-muted hover:text-ink"
                    aria-label={`Download ${option.label}`}
                  >
                    {downloadingId === option.id ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                  </Button>
                </div>
              </div>
            );
          })}
          </div>
        </div>
      )}

      {selectedImageUrls.length > 0 && onClearSelectedImage ? (
        <div className="mt-4 flex justify-end">
          <Button type="button" variant="ghost" size="sm" className="text-muted hover:text-destructive" onClick={onClearSelectedImage}>
            Clear all images
          </Button>
        </div>
      ) : null}
    </div>
  );
}