export function isAndroid(userAgent: string): boolean {
    return /\bAndroid\b/.test(userAgent);
}
