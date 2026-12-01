import { Schema, model } from 'mongoose';

const CategorySchema = new Schema(
  {
    _id: { type: String }, // category id from the JSON, e.g. "hairstyle_men"
    name: { type: String, required: true },
    gender: { type: String }, // only present in some categories of the JSON
    subTitle: { type: String }, // e.g. AI Photography sub-categories (from config/categories.json)
    colors: [{ _id: false, id: String, name: String, prompt: String }], // hairstyle colour options
    imageCount: { type: Number, default: 0 }, // images listed in this category; precomputed to avoid counting
    parent: { type: String }, // id of the group this category belongs to (e.g. "hairstyle")
    isGroup: { type: Boolean, default: false }, // group = only a container for sub-categories
    previewPath: { type: String }, // Top Carousel entries: video (or image) shown for the entry, path only
    timing: { type: Number }, // Top Carousel entries: seconds to show it (video duration), the API formats it as HH:MM:SS
    order: { type: Number, default: 0 },
  },
  { versionKey: false }
);

CategorySchema.index({ order: 1 });

export default model('Category', CategorySchema);
