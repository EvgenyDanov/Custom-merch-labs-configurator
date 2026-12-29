/** Customer print sources only; admin catalog/model/font limits are separate. */
export const MAX_PRINT_UPLOAD_MB=40;
export const MAX_PRINT_UPLOAD_BYTES=MAX_PRINT_UPLOAD_MB*1024*1024;
export const MAX_PRINT_UPLOAD_SIDE=12000;
export const MAX_PRINT_UPLOAD_PIXELS=40_000_000;
export type PrintUploadKind='png'|'jpg'|'svg'|'webp';
export const PRINT_UPLOAD_NAME=/^[a-f0-9-]{36}\.(?:png|jpg|svg|webp)$/;
