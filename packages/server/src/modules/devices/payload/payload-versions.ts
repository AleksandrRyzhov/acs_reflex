/**
 * Versions of what the builders in this directory put on a terminal (step 107;
 * stage2 plan, «Сверка в SQL»; ADR-0018).
 *
 * The reconciliation (step 108) compares a hash of the persona's DATA with the
 * hash stored when it was applied — it never sees the request body. So a code
 * change that alters the body (a new field, another name rule, another time
 * format) would not reach the terminals already in sync: the data did not
 * change, the hash did not either. The version is part of every hash; raising
 * it makes every row differ and re-sends everything on the next round.
 *
 * `payload-golden.spec.ts` pins the builders' output to the version: change
 * the output without raising the version and the test fails. Raise it — and
 * say so in the release notes (plan, «Эксплуатация»): after the update every
 * terminal is rewritten, which takes a while on 5000 people.
 */

/**
 * `UserInfo`, `CardInfo`, the week plan and the template. One number for all
 * of them: a change is rare, and a split would only save re-sending the parts
 * that did not change — at the price of four versions to keep apart.
 */
export const PAYLOAD_VERSION = 1;

/**
 * The face: `FaceDataRecord` now, and from step 114 the parameters of the
 * derived JPEG (size, quality budget). Separate from `PAYLOAD_VERSION` because
 * re-sending faces is the expensive part — ~1.5 h per terminal on 5000 people
 * (plan, «Раунды») — and should not ride on a change of the name rule.
 */
export const FACE_PROFILE_VERSION = 1;
