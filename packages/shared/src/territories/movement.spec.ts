import { describe, expect, it } from 'bun:test';
import type { EventKind } from '../events/kinds';
import { eventMovement, type Movement, type PlacementForMovement } from './movement';

const ZONE = 7;
const OUTER = 3;

/** Дверь в зоне 7, вторая сторона — снаружи; терминал и кнопка — как в форме по умолчанию. */
const placed = (overrides: Partial<PlacementForMovement> = {}): PlacementForMovement => ({
  territoryId: ZONE,
  outerTerritoryId: null,
  terminalDirection: 'in',
  buttonDirection: 'out',
  ...overrides,
});

const FACE_ACCESS: EventKind = 'passage.face';
const FACE_DENIED: EventKind = 'denied.faceUnknown';
const BUTTON_PRESSED: EventKind = 'button.exitPressed';
const BUTTON_RELEASED: EventKind = 'button.exitReleased';
const BUTTON_REFUSED: EventKind = 'button.exitBlocked';
const REMOTE_OPEN: EventKind = 'remote.doorOpened';
const DOOR_OPENED: EventKind = 'door.opened';

describe('eventMovement', () => {
  it.each<[string, EventKind, PlacementForMovement | null, Movement | null]>([
    ['доступ при «in» — снаружи в зону', FACE_ACCESS, placed(), { from: null, to: ZONE }],
    ['доступ при «out» — из зоны наружу', FACE_ACCESS, placed({ terminalDirection: 'out' }), { from: ZONE, to: null }],
    ['отказ — по направлению терминала', FACE_DENIED, placed(), { from: null, to: ZONE }],
    ['кнопка «out» — из зоны наружу', BUTTON_PRESSED, placed(), { from: ZONE, to: null }],
    ['кнопка «in» — снаружи в зону', BUTTON_PRESSED, placed({ buttonDirection: 'in' }), { from: null, to: ZONE }],
    ['кнопка отпущена — нет направления', BUTTON_RELEASED, placed(), null],
    ['кнопка не открыла дверь — нет направления', BUTTON_REFUSED, placed(), null],
    ['удалённое открытие — нет направления', REMOTE_OPEN, placed(), null],
    ['«дверь открыта» — нет направления', DOOR_OPENED, placed(), null],
    ['дверь не размещена — нет направления', FACE_ACCESS, null, null],
    [
      'нет зоны двери — нет направления',
      FACE_ACCESS,
      placed({ territoryId: null, terminalDirection: null, buttonDirection: null }),
      null,
    ],
    ['терминал «не учитывать» — нет направления', FACE_ACCESS, placed({ terminalDirection: null }), null],
    ['кнопка «не учитывать» — нет направления', BUTTON_PRESSED, placed({ buttonDirection: null }), null],
    ['вторая сторона снаружи — from: null', FACE_ACCESS, placed({ outerTerritoryId: null }), { from: null, to: ZONE }],
    ['вторая сторона — зона: оба номера', FACE_ACCESS, placed({ outerTerritoryId: OUTER }), { from: OUTER, to: ZONE }],
    [
      'вторая сторона — зона, выход: оба номера',
      FACE_ACCESS,
      placed({ outerTerritoryId: OUTER, terminalDirection: 'out' }),
      { from: ZONE, to: OUTER },
    ],
  ])('%s', (_name, kind, placement, expected) => {
    expect(eventMovement(kind, placement)).toEqual(expected);
  });
});
