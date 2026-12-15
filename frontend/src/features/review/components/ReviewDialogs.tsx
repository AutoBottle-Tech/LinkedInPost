import { Dialog } from '../../../components/Dialog';
import { CompareDialog } from '../../compare/CompareDialog';
import { useReviewFlow } from '../context/useReviewFlow';
import { useReviewFlowEditor } from '../context/ReviewFlowEditorContext';

export function ReviewDialogs() {
  const {
    pendingVariantIndex,
    setPendingVariantIndex,
    setOpenMediaAfterVariantConfirm,
    openMediaAfterVariantConfirm,
    sheetVariants,
    routed,
    setActiveWorkspacePanel,
    pendingClose,
    setPendingClose,
    onCancel,
    pendingNavigateToVariants,
    setPendingNavigateToVariants,
    setReviewPhase,
    editorVariantIndex,
  } = useReviewFlow();
  const {
    applySheetVariantBase,
    setEditorText,
    editorBaselineText,
    setSelection,
    setInstruction,
    setQuickChangePreview,
    setVariantsPreview,
    compareState,
    setCompareState,
  } = useReviewFlowEditor();

  const targetVariant = pendingVariantIndex !== null ? sheetVariants[pendingVariantIndex] : undefined;
  const targetLabel = targetVariant ? `Variant ${targetVariant.originalIndex + 1}` : 'another variant';
  const currentLabel = `Variant ${(editorVariantIndex ?? 0) + 1}`;

  return (
    <>
      <Dialog
        open={pendingVariantIndex !== null}
        title={`Switch to ${targetLabel}?`}
        description={`Your unsaved edits to ${currentLabel} will be lost.`}
        confirmLabel="Discard edits and switch"
        cancelLabel="Keep editing"
        onCancel={() => {
          setOpenMediaAfterVariantConfirm(false);
          setPendingVariantIndex(null);
        }}
        onConfirm={() => {
          if (pendingVariantIndex === null) {
            return;
          }

          const variant = sheetVariants[pendingVariantIndex];
          const alsoMedia = openMediaAfterVariantConfirm;
          setPendingVariantIndex(null);
          setOpenMediaAfterVariantConfirm(false);
          if (!variant) {
            return;
          }

          if (routed?.screen === 'editor') {
            routed.onNavigateToEditor(variant.originalIndex, { openMedia: alsoMedia });
            return;
          }

          applySheetVariantBase(variant, pendingVariantIndex ?? undefined);
          if (alsoMedia) {
            setActiveWorkspacePanel('media');
          }
        }}
      />

      <Dialog
        open={pendingClose}
        title="Leave without saving?"
        description="Your unsaved edits will be lost. Drafts already saved stay as they are."
        confirmLabel="Discard edits and leave"
        cancelLabel="Keep editing"
        onCancel={() => {
          setPendingClose(false);
        }}
        onConfirm={() => {
          setPendingClose(false);
          onCancel();
        }}
      />

      <Dialog
        open={pendingNavigateToVariants}
        title="Back to variants without saving?"
        description="Your unsaved edits will be lost. Drafts already saved stay as they are."
        confirmLabel="Discard edits and continue"
        cancelLabel="Keep editing"
        onCancel={() => setPendingNavigateToVariants(false)}
        onConfirm={() => {
          setPendingNavigateToVariants(false);
          if (routed) {
            routed.onNavigateToVariants();
            return;
          }
          setEditorText(editorBaselineText);
          setSelection(null);
          setInstruction('');
          setQuickChangePreview(null);
          setVariantsPreview(null);
          setReviewPhase('pick-variant');
        }}
      />

      <CompareDialog
        open={compareState !== null}
        scope={compareState?.scope || 'whole-post'}
        title={compareState?.title || 'Compare preview'}
        currentText={compareState?.currentText || ''}
        proposedText={compareState?.proposedText || ''}
        resultingText={compareState?.resultingText || ''}
        onCancel={() => setCompareState(null)}
        onConfirm={() => compareState?.onConfirm()}
      />
    </>
  );
}
