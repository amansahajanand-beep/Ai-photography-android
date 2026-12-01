import { Schema, model } from 'mongoose';

const ImageSchema = new Schema(
  {
    templateId: { type: String, required: true }, // "id" of the template in the JSON
    categoryId: { type: String, required: true },
    name: { type: String, required: true },
    previewPath: { type: String, required: true }, // path only; host comes from CDN_BASE_URL
    gender: { type: String },
    costCoins: { type: Number },
    aspectRatio: { type: String },
    numInputs: { type: Number },
    minPeople: { type: Number },
    prompt: { type: String },
    negativePrompt: { type: String },
    styleTitlePrompt: { type: String }, // AI Photography templates (80s & 90s, LinkedIn Headshot, Old Money, ...)
    styleDescPrompt: { type: String },
    beforePath: { type: String }, // Beard / Fun: the "before" photo shown next to the result
    value: { type: String }, // Beard / Hairstyle: the style value sent to the generate API
    color: { type: String }, // Fun: the hair colour sent to the generate API
    description: { type: String },
    subTitle: { type: String },
    seq: { type: Number, required: true }, // global, stable order; used as cursor key
    canonical: { type: Boolean, default: true }, // false for repeats of a template listed elsewhere
  },
  { versionKey: false }
);

// Idempotent seeding: a template can exist once per category.
ImageSchema.index({ categoryId: 1, templateId: 1 }, { unique: true });
// Category feed: equality on categoryId, range + sort on seq.
ImageSchema.index({ categoryId: 1, seq: 1 });
// Detail lookup by the JSON template id (canonical copy).
ImageSchema.index({ templateId: 1, canonical: 1 });
// All-images feed (no duplicates).
ImageSchema.index({ canonical: 1, seq: 1 });

export default model('Image', ImageSchema);
