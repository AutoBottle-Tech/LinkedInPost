import { defaultAltText, isCarouselChannel, type Slide } from './slideModel';
import { carouselSignature } from './carouselContext';

export interface ApplySlidesDeps {
  /** Renders one slide to a JPEG blob. */
  render: (slide: Slide, index: number, total: number) => Promise<Blob>;
  /** Uploads one rendered slide; resolves to its stored URL. */
  upload: (file: File) => Promise<string>;
  /** Replaces the post's selected images (used to clear while uploading and to roll back). */
  setSelectedImageUrls: (urls: string[]) => void;
  /** Best effort: persist alt texts on the row so queue/schedule publish use them. Failure only warns. */
  saveAltTexts?: (altTexts: string[]) => Promise<void>;
  onProgress?: (done: number, total: number) => void;
}

export interface ApplySlidesResult {
  urls: string[];
  altByUrl: Record<string, string>;
  blobs: Blob[];
  altSaveFailed: boolean;
}

/**
 * Renders every slide, uploads it, selects the uploaded images and saves alt text.
 * On any render/upload failure the previous selection is restored and the error is rethrown (rollback).
 */
export async function applySlidesToPost(params: {
  slides: Slide[];
  previousUrls: string[];
  deps: ApplySlidesDeps;
}): Promise<ApplySlidesResult> {
  const { slides, previousUrls, deps } = params;
  try {
    const blobs: Blob[] = [];
    for (let i = 0; i < slides.length; i += 1) blobs.push(await deps.render(slides[i], i, slides.length));
    deps.setSelectedImageUrls([]);
    const altByUrl: Record<string, string> = {};
    const urls: string[] = [];
    for (let i = 0; i < blobs.length; i += 1) {
      const url = await deps.upload(new File([blobs[i]], `carousel-slide-${String(i + 1).padStart(2, '0')}.jpg`, { type: 'image/jpeg' }));
      altByUrl[url] = slides[i].altText.trim() || defaultAltText(slides[i]);
      urls.push(url);
      deps.onProgress?.(i + 1, blobs.length);
    }
    deps.setSelectedImageUrls(urls);
    let altSaveFailed = false;
    if (deps.saveAltTexts) {
      try {
        await deps.saveAltTexts(urls.map((u) => altByUrl[u] ?? ''));
      } catch (error) {
        console.warn('[carousel] could not save alt text on the topic', error);
        altSaveFailed = true;
      }
    }
    return { urls, altByUrl, blobs, altSaveFailed };
  } catch (error) {
    deps.setSelectedImageUrls(previousUrls);
    throw error;
  }
}

/** True when Publish/Approve/Schedule must attach the carousel slides first. */
export function needsAutoAttach(params: {
  format: 'single' | 'carousel';
  channel: string;
  slides: Slide[];
  aspect: string;
  themeId: string;
  appliedSig: string;
}): boolean {
  const { format, channel, slides, aspect, themeId, appliedSig } = params;
  if (format !== 'carousel' || !isCarouselChannel(channel) || slides.length === 0) return false;
  return appliedSig !== carouselSignature(slides, aspect, themeId);
}
