/**
 * True only in a build that asked for the dev sign-in by name (`LISTORA_WEB_DEV_SIGN_IN=1`;
 * vite.config.ts). A constant at build time, so the production build drops the dev driver.
 */
declare const __LISTORA_DEV_SIGN_IN__: boolean;
