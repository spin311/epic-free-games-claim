export function isAndroid(userAgent: string): boolean {
    return /\bAndroid\b/.test(userAgent);
}

export function isIPhone(userAgent: string): boolean {
    return /\biPhone\b/.test(userAgent);
}
