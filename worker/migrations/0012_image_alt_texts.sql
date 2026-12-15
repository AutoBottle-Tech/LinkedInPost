-- Per-image alt texts (JSON array of strings aligned to the row's selected image URLs; '' = none).
ALTER TABLE pipeline_state ADD COLUMN image_alt_texts_json TEXT NOT NULL DEFAULT '';
