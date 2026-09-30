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
 *
 * 2 — step 115: the executor sends the pin. The builders' output did not
 * change (`userInfoSetUpBody` has taken a pin since step 107), what changed is
 * the pin given to it: under 1 every person went with `""`. The hash already
 * held the pin's `set_at`, so without the raise the people written under 1
 * would never get their pins (ADR-0019, п. 23).
 */
export const PAYLOAD_VERSION = 2;

/**
 * The face: `FaceDataRecord` and the parameters of the derived JPEG
 * (`TERMINAL_FACE_PROFILE`: box, byte budget, qualities). Separate from
 * `PAYLOAD_VERSION` because re-sending faces is the expensive part — ~1.5 h
 * per terminal on 5000 people (plan, «Раунды») — and should not ride on a
 * change of the name rule.
 *
 * 2 — step 114 put the JPEG parameters in. No face had been sent under 1
 * (the executor wrote none before step 114), so raising it re-sent nothing.
 */
export const FACE_PROFILE_VERSION = 2;
