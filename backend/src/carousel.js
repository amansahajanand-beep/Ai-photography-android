// The Top Carousel festivals (Top Carousel/main.json) are child categories of the existing "top_carousel" category.
// top_carousel keeps its own images, name and position; it just becomes a group that also lists the festivals.
export const CAROUSEL_GROUP_ID = 'top_carousel';
export const CAROUSEL_GROUP_NAME = 'Top Carousel'; // only used when the JSON has no top_carousel category

// "AI Photography" shows two Top Carousel festivals as its own sub-categories and hides 80s & 90s.
// API-only view: no records are copied, moved or deleted (80s_90s stays in the DB and is still reachable by its own id).
export const AI_PHOTOGRAPHY_GROUP_ID = 'ai_photography';
export const AI_PHOTOGRAPHY_HIDDEN_IDS = ['80s_90s'];
export const AI_PHOTOGRAPHY_CAROUSEL_IDS = ['christmas', 'cinematic'];
