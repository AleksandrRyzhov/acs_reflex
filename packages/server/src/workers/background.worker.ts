import { serveTasks } from '../common/workers/worker-protocol';
import { BACKGROUND_TASKS } from './tasks';

/** Вход фонового потока сервера (ADR-0050): запускает его `WorkerPool`. */
serveTasks(BACKGROUND_TASKS);
