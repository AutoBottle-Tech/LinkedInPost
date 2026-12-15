/**
 * Stickiness knowledge only.
 *
 * The former `stickinessModule` was a no-op enrichment (it always returned zeroed scores and was never registered in
 * the orchestrator). SUCCESs scoring happens post-creation in `_shared/selector.ts`, which scores the generated text
 * against this rubric — so only the rubric is exported here.
 */
export { default as successFramework } from './knowledge/success-framework.md';
