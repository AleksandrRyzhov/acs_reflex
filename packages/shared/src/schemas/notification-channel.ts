import { z } from 'zod';
import { DELIVERY_CHANNELS } from '../notifications/delivery';

/** Параметр пути `:channel` — `POST /notifications/channels/:channel/retry` (шаг 188). */
export const deliveryChannelParamSchema = z.enum(DELIVERY_CHANNELS);
