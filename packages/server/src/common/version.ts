import serverPackage from '../../package.json';

/**
 * Версия сервера — из `packages/server/package.json`: её поднимает выпуск
 * (шаг 84, `deploy/release.sh`), её показывают health и экран «Система».
 */
export const APP_VERSION: string = serverPackage.version;
