// ES-module face of track-core.js (a classic UMD script so Node tests can load it too).
import "./track-core.js";
export const { iou, crossing, pointInPolygon, hungarian, Tracker, Counter } = globalThis.TrackCore;
