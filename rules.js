// What each role may do in a LiveKit room, and how text from users is cleaned. Shared by server.js and worker.js.

export const ROLES = {
  camera: { canPublish: true, canPublishSources: ['camera', 'microphone'], canPublishData: true, canSubscribe: false },
  commentary: { canPublish: true, canPublishSources: ['microphone'], canPublishData: false, canSubscribe: false },
  scorer: { canPublish: false, canPublishData: false, canSubscribe: false, canUpdateOwnMetadata: true }, // the score rides on its attributes
  viewer: { canPublish: false, canPublishData: false, canSubscribe: true, hidden: true },
};

// No invisible or direction-changing characters (joiners stay: emoji and Indian scripts need them); line breaks and
// other controls become one space. Cut by characters, not UTF-16 units, so an emoji is never split in half.
export const clean = (s, max) => [...String(s ?? '').replace(/(?![\u200c\u200d])\p{Cf}/gu, '').replace(/[\p{Cc}\s]+/gu, ' ').trim()].slice(0, max).join('').trimEnd();
