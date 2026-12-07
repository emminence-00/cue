/** Minimum clip length in seconds, shared by reducer and timeline UI. */
export const MIN_CLIP = 0.1;

/**
 * Starting length of a single clip dropped on a timeline lane. Without it a
 * 3-minute source lands as a 3-minute block that fills the whole timeline
 * viewport, and the fit-zoom floor leaves no way to shrink it. The user can
 * always drag the right trim handle to lengthen it again.
 */
export const DEFAULT_CLIP_SECONDS = 5;

export const MIN_ELEMENT = 0.2;
