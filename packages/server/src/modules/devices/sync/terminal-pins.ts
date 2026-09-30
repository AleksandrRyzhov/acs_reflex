import { Inject, Injectable } from '@nestjs/common';
import type { PrismaLike } from '../../../database/transaction.types';
import { PersonaPinsRepository } from '../../personas/pin/persona-pins.repository';
import { PIN_CIPHER, type EncryptedPin, type PinCipher } from '../../personas/pin/pin-cipher';

/**
 * Pins on their way to a terminal (step 115; ADR-0009; ADR-0018, п. 5; stage2
 * plan, «Безопасность»).
 *
 * The only place a stored pin is decrypted outside tests — the guard in
 * terminal-pins.spec.ts fails on any other `.decrypt(` of the pin cipher. The
 * executor reads the ciphertext with the rest of the person and opens it inside
 * the lane task of `UserInfo/SetUp`, right before the body is made: the plain
 * pin lives in that call and in the body, nowhere else — not in the plan, not
 * in the applied state, not in an error.
 */
@Injectable()
export class TerminalPins {
  constructor(
    private readonly pins: PersonaPinsRepository,
    @Inject(PIN_CIPHER) private readonly cipher: PinCipher,
  ) {}

  /**
   * The fingerprint of the key pins are opened with. Part of what a person's
   * write is made of (`syncInputHash`): a pin the key did not open is a sticky
   * error, and the right key — a restart with it — is a new input, so the
   * person is written again and the pin goes.
   */
  get keyId(): string {
    return this.cipher.keyId;
  }

  /** The sealed pins of these people; a person without a pin is absent. */
  findSealed(db: PrismaLike, personaIds: readonly string[]): Promise<Map<string, EncryptedPin>> {
    return this.pins.findEncryptedByPersonaIds(db, personaIds);
  }

  /**
   * The plain pin, or `null` when this key does not open it: another
   * `PIN_MASTER_KEY` (a database restored without its `.env`), a row moved to
   * another person (AAD), damaged bytes. Which of them — is not said: the
   * reason is the same for the operator, and the error of the cipher is not
   * something to carry around next to a pin.
   */
  open(personaId: string, sealed: EncryptedPin): string | null {
    // A foreign key fails the tag anyway; checking the fingerprint first only
    // spares the attempt.
    if (sealed.keyId !== this.cipher.keyId) return null;
    try {
      return this.cipher.decrypt(personaId, sealed);
    } catch {
      return null;
    }
  }
}
