-- Persist generation-worker carousel plans (JSON array of {variantIndex, plan}) with the draft.
ALTER TABLE pipeline_state ADD COLUMN carousel_plans_json TEXT NOT NULL DEFAULT '';
